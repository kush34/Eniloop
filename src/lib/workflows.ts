import pg from 'pg';
import { randomUUID } from 'node:crypto';
import type { SavedWorkflow, Workflow } from '../worker/workflows/workflows.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const fields = "id::text, version, definition";
type Row = { id: string; version: number; definition: Workflow };
const fromRow = ({ id, version, definition }: Row): SavedWorkflow => ({ ...definition, id, version });
export { workflowId } from './workflow-identifiers.ts';
export const workflowVersion = /^[1-9]\d{0,8}$/;

export async function listWorkflows(owner: string) {
  const result = await pool.query<Row>(`SELECT DISTINCT ON (workflow_versions.id) ${fields} FROM workflow_versions
    WHERE owner=$1 ORDER BY workflow_versions.id, version DESC`, [owner]);
  return result.rows.map(fromRow).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getWorkflow(owner: string, id: string, version: number) {
  const result = await pool.query<Row>(`SELECT ${fields} FROM workflow_versions WHERE owner=$1 AND id=$2 AND version=$3`, [owner, id, version]);
  return result.rows[0] && fromRow(result.rows[0]);
}

export async function getLatestWorkflow(owner: string, id: string) {
  const result = await pool.query<Row>(`SELECT ${fields} FROM workflow_versions WHERE owner=$1 AND id=$2 ORDER BY version DESC LIMIT 1`, [owner, id]);
  return result.rows[0] && fromRow(result.rows[0]);
}

export async function saveWorkflow(owner: string, definition: Workflow, previous?: { id: string; version: number }) {
  const result = await pool.query<Row>(`INSERT INTO workflow_versions (owner, id, version, definition)
    SELECT $1, $2::uuid, $3::int+1, $4::jsonb
    WHERE $3::int=COALESCE((SELECT MAX(version) FROM workflow_versions WHERE owner=$1 AND id=$2), 0)
    ON CONFLICT DO NOTHING RETURNING ${fields}`, [owner, previous?.id ?? randomUUID(), previous?.version ?? 0, JSON.stringify(definition)]);
  return result.rows[0] && fromRow(result.rows[0]);
}
