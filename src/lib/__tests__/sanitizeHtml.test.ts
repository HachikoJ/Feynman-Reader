/** @jest-environment jsdom */

import { sanitizeHtml } from '../sanitizeHtml'

describe('sanitizeHtml', () => {
  it.each([
    '<script>alert(1)</script><img src=x onerror="alert(1)"><a href="javascript:alert(1)">link</a>',
    '<div><svg><a xlink:href="javascript:alert(1)" onload="alert(1)"><text>safe</text></a></svg></div>',
  ])('removes executable HTML payloads', payload => {
    const output = sanitizeHtml(payload)

    expect(output).not.toMatch(/<script|on\w+\s*=|javascript:/i)
    expect(output).not.toContain('alert(1)')
  })

  it('keeps safe Mermaid SVG content while removing detached subtree escapes', () => {
    const output = sanitizeHtml(
      '<svg viewBox="0 0 100 40"><g><text>流程图</text><foreignObject><script>alert(1)</script></foreignObject></g></svg>',
      true
    )

    expect(output).toContain('<svg')
    expect(output).toContain('流程图')
    expect(output).not.toMatch(/foreignObject|script|alert\(1\)/i)
  })
})
