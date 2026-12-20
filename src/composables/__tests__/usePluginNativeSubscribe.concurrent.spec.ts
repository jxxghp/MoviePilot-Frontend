import { usePluginNativeSubscribe, type NativeSubscribe } from '@/composables/usePluginNativeSubscribe'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), delete: vi.fn(), success: vi.fn(), error: vi.fn() }))
vi.mock('@/api', () => ({
  default: createDataApiMock({ get: mocks.get, post: mocks.post, delete: mocks.delete }),
  isApiRequestCancellation: () => false,
}))
vi.mock('vue-toastification', () => ({ useToast: () => ({ success: mocks.success, error: mocks.error }) }))

async function renderSubscribe() {
  let nativeSubscribe!: NativeSubscribe
  await renderWithProviders(
    defineComponent({
      setup() {
        nativeSubscribe = usePluginNativeSubscribe()
        return () => null
      },
    }),
    { initialState: { user: { permissions: { subscribe: true }, superUser: true } } },
  )
  return nativeSubscribe
}
const movie = (id: string) => ({
  media_id: id,
  media_source: 'themoviedb',
  title: `Movie ${id}`,
  type: '电影' as const,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.get.mockImplementation((url: string) => {
    if (url.startsWith('system/setting/')) return { value: {} }
    throw new Error(url)
  })
  mocks.post.mockImplementation(async (url: string, payload?: unknown) => {
    if (url === 'media/status') {
      const items = payload as { media_id: string }[]
      return items.map(item => ({
        subscribed: item.media_id === '1',
        item_id: null,
        seasons: {},
      }))
    }
    return { id: 200 }
  })
  mocks.delete.mockResolvedValue({})
})

describe('independent concurrent plugin subscriptions', () => {
  it.each(['same batch', 'first batch finishes last'])('keeps each movie identity with %s', async order => {
    const subscribe = await renderSubscribe()
    let release!: () => void
    if (order === 'first batch finishes last') {
      mocks.post.mockImplementationOnce(async () => {
        await new Promise<void>(resolve => {
          release = resolve
        })
        return [{ subscribed: true, item_id: null, seasons: {} }]
      })
    }
    const first = subscribe(movie('1'))
    if (order === 'first batch finishes last') await waitFor(() => expect(release).toBeTypeOf('function'))
    await subscribe(movie('2'))
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('subscribe/', expect.objectContaining({ media_id: '2' })),
    )
    const batches = mocks.post.mock.calls.filter(([path]) => path === 'media/status')
    if (order === 'first batch finishes last') {
      expect(batches).toHaveLength(2)
      expect(screen.queryByRole('button', { name: '确认' })).not.toBeInTheDocument()
      release()
    } else {
      expect(batches).toHaveLength(1)
      expect(batches[0][1]).toHaveLength(2)
    }
    await fireEvent.click(await screen.findByRole('button', { name: '确认' }))
    await first
    await waitFor(() => expect(mocks.delete).toHaveBeenCalledWith('subscribe/media/1', expect.anything()))
    expect(mocks.delete).not.toHaveBeenCalledWith('subscribe/media/2', expect.anything())
  })

  it('keeps an already-open confirmation bound to its movie while another operation starts', async () => {
    const subscribe = await renderSubscribe()
    const first = subscribe(movie('1'))
    const confirm = await screen.findByRole('button', { name: '确认' })
    await subscribe(movie('2'))
    await fireEvent.click(confirm)
    await first
    await waitFor(() => expect(mocks.delete).toHaveBeenCalledWith('subscribe/media/1', expect.anything()))
    expect(mocks.delete).not.toHaveBeenCalledWith('subscribe/media/2', expect.anything())
    expect(mocks.post).toHaveBeenCalledWith('subscribe/', expect.objectContaining({ media_id: '2' }))
  })
})
