import NotFoundPage from '@/pages/[...all].vue'
import { fireEvent, screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  route: { path: '/missing/route' },
  router: {
    back: vi.fn(),
    replace: vi.fn(),
  },
}))

vi.mock('vue-router', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => mocks.route,
    useRouter: () => mocks.router,
  }
})

describe('not found page', () => {
  const originalHistoryLengthDescriptor = Object.getOwnPropertyDescriptor(window.history, 'length')

  beforeEach(() => {
    mocks.route.path = '/missing/route'
    mocks.router.back.mockReset()
    mocks.router.replace.mockReset()
  })

  afterEach(() => {
    if (originalHistoryLengthDescriptor) {
      Object.defineProperty(window.history, 'length', originalHistoryLengthDescriptor)
    }
  })

  it('shows the requested path and navigates back when browser history is available', async () => {
    Object.defineProperty(window.history, 'length', { configurable: true, value: 3 })

    await renderWithProviders(NotFoundPage, {
      global: {
        stubs: {
          RouterLink: {
            props: ['to'],
            template: '<a :href="to"><slot /></a>',
          },
        },
      },
    })

    expect(screen.getByRole('heading', { level: 2, name: '页面不存在' })).toBeInTheDocument()
    expect(screen.getByText('/missing/route')).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '返回上一页' }))
    expect(mocks.router.back).toHaveBeenCalledTimes(1)
    expect(mocks.router.replace).not.toHaveBeenCalled()
  })

  it('falls back to home navigation when no previous history entry exists', async () => {
    Object.defineProperty(window.history, 'length', { configurable: true, value: 1 })

    await renderWithProviders(NotFoundPage, {
      global: {
        stubs: {
          RouterLink: {
            props: ['to'],
            template: '<a :href="to"><slot /></a>',
          },
        },
      },
    })

    await fireEvent.click(screen.getByRole('button', { name: '返回上一页' }))
    expect(mocks.router.back).not.toHaveBeenCalled()
    expect(mocks.router.replace).toHaveBeenCalledWith('/')
  })
})
