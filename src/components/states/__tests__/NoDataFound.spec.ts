import NoDataFound from '@/components/states/NoDataFound.vue'
import { screen, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it } from 'vitest'

describe('NoDataFound', () => {
  it('renders 404 state with primary tone, status pill, meta, and action buttons', async () => {
    await renderWithProviders(NoDataFound, {
      props: {
        errorCode: '404',
        errorDescription: '请检查地址是否正确。',
        errorTitle: '页面不存在',
      },
      slots: {
        button: '<button type="button">返回首页</button>',
        meta: '<span>/missing-page</span>',
      },
    })

    const region = screen.getByRole('status', { name: '页面不存在' })
    expect(region).toHaveAttribute('data-tone', 'primary')
    expect(region).toHaveTextContent('404')
    expect(region).toHaveTextContent('请检查地址是否正确。')
    expect(region).toHaveTextContent('/missing-page')
    expect(within(region).getByRole('button', { name: '返回首页' })).toBeInTheDocument()
  })

  it('switches to alert role and error tone for 5xx failures', async () => {
    await renderWithProviders(NoDataFound, {
      props: {
        errorCode: '500',
        errorDescription: '连接后端服务失败，请稍后重试。',
        errorTitle: '服务连接失败',
      },
    })

    const alert = screen.getByRole('alert', { name: '服务连接失败' })
    expect(alert).toHaveAttribute('data-tone', 'error')
    expect(alert).toHaveTextContent('500')
  })

  it('switches to warning tone for access restriction status codes', async () => {
    await renderWithProviders(NoDataFound, {
      props: {
        errorCode: '403',
        errorTitle: '无访问权限',
      },
    })

    const alert = screen.getByRole('alert', { name: '无访问权限' })
    expect(alert).toHaveAttribute('data-tone', 'warning')
  })

  it('omits the status code pill when errorCode is not supplied and honors custom icon/iconColor', async () => {
    const { container } = await renderWithProviders(NoDataFound, {
      props: {
        errorTitle: '暂无整理记录',
        icon: 'mdi-folder-open-outline',
        iconColor: 'info',
      },
    })

    const region = screen.getByRole('status', { name: '暂无整理记录' })
    expect(region).toHaveAttribute('data-tone', 'info')
    expect(container.querySelector('.no-data-code-pill')).toBeNull()
    expect(container.querySelector('.no-data-custom-icon')).not.toBeNull()
  })
})
