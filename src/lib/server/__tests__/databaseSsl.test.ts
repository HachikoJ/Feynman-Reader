import { databaseSslConfig } from '../databaseSsl'

describe('database SSL configuration', () => {
  const originalCa = process.env.DATABASE_SSL_CA

  afterEach(() => {
    if (originalCa === undefined) delete process.env.DATABASE_SSL_CA
    else process.env.DATABASE_SSL_CA = originalCa
  })

  it('allows local PostgreSQL without TLS', () => {
    delete process.env.DATABASE_SSL_CA
    expect(databaseSslConfig('postgres://user:pass@localhost/db')).toBe(false)
  })

  it('requires a CA for remote PostgreSQL', () => {
    delete process.env.DATABASE_SSL_CA
    expect(() => databaseSslConfig('postgres://user:pass@db.example.test/db')).toThrow('DATABASE_SSL_CA')
  })

  it('returns certificate validation for remote PostgreSQL with a CA', () => {
    process.env.DATABASE_SSL_CA = '-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----'
    expect(databaseSslConfig('postgres://user:pass@db.example.test/db')).toEqual({
      ca: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    })
  })
})
