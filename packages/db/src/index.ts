import pg from 'pg'
import { readFile } from 'node:fs/promises'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
export type Transaction = pg.PoolClient

export async function migrate() {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  await pool.query(sql)
}

export async function transaction<T>(work: (client: Transaction) => Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
