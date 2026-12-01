/** @jest-environment jsdom */

import { render, screen, waitFor } from '@testing-library/react'
import LoginPage from '../page'

jest.mock('@/lib/accountClient', () => {
  const actual = jest.requireActual('@/lib/accountClient')
  return { ...actual, getAccount: jest.fn(async () => ({ user: null, configured: true })) }
})

describe('login page authentication transition', () => {
  const previousWatcha = process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED
  const previousBypass = process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS

  afterEach(() => {
    if (previousWatcha === undefined) delete process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED
    else process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED = previousWatcha
    if (previousBypass === undefined) delete process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS
    else process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS = previousBypass
  })

  it('shows only password account controls during filing review', async () => {
    process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED = 'false'
    process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS = 'false'
    render(<LoginPage />)
    await waitFor(() => expect(screen.getByRole('button', { name: '登录' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '注册账号' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '使用【观猹】登录' })).not.toBeInTheDocument()
  })

  it('shows only Watcha login after OAuth is enabled', async () => {
    process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED = 'true'
    process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS = 'false'
    render(<LoginPage />)
    await waitFor(() => expect(screen.getByRole('link', { name: '使用【观猹】登录' })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: '登录' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '注册账号' })).not.toBeInTheDocument()
  })

  it('keeps Watcha as the only entry when a stale local bypass flag remains', async () => {
    process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED = 'true'
    process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS = 'true'
    render(<LoginPage />)
    await waitFor(() => expect(screen.getByRole('link', { name: '使用【观猹】登录' })).toBeInTheDocument())
    expect(screen.queryByText('备案期间使用本地模式')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '登录' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '注册账号' })).not.toBeInTheDocument()
  })

  it('keeps the password form mounted with an inline error when sign-in fails', async () => {
    process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED = 'false'
    process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS = 'false'
    const originalFetch = global.fetch
    global.fetch = jest.fn(async () => ({
      ok: false,
      json: async () => ({ error: '用户名或密码错误' })
    })) as unknown as typeof fetch

    try {
      const { fireEvent } = await import('@testing-library/react')
      render(<LoginPage />)
      await waitFor(() => expect(screen.getByRole('button', { name: '登录' })).toBeInTheDocument())
      fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'reader1' } })
      fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'wrongpass123' } })
      fireEvent.click(screen.getByRole('button', { name: '登录' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('用户名或密码错误')
      expect(screen.getByLabelText('用户名')).toHaveValue('reader1')
      expect(screen.getByRole('button', { name: '登录' })).toBeInTheDocument()
    } finally {
      global.fetch = originalFetch
    }
  })

  it('shows a readable status when Watcha login is cancelled', async () => {
    process.env.NEXT_PUBLIC_FEYNMAN_WATCHA_OAUTH_ENABLED = 'true'
    process.env.NEXT_PUBLIC_FEYNMAN_LOCAL_AUTH_BYPASS = 'false'
    window.history.replaceState({}, '', '/login?auth=cancelled&returnTo=%2F')
    render(<LoginPage />)
    expect(await screen.findByText('已取消登录')).toBeInTheDocument()
    expect(screen.getByText('你没有完成【观猹】授权，账号信息未发生变化。准备好后可以重新点击登录。')).toBeInTheDocument()
    expect(window.location.search).toBe('?returnTo=%2F')
  })
})
