export type DatabaseSslConfig = false | { ca: string; rejectUnauthorized: true }

export function databaseSslConfig(connectionString: string): DatabaseSslConfig {
  const host = new URL(connectionString).hostname.toLowerCase()
  if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) return false

  const ca = process.env.DATABASE_SSL_CA?.replace(/\\n/g, '\n').trim()
  if (!ca) throw new Error('DATABASE_SSL_CA is required for remote PostgreSQL connections.')
  return { ca, rejectUnauthorized: true }
}
