import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from './config.js'

let dbInstance: DatabaseSync | null = null

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance
  const dbPath = config.sqlitePath
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  dbInstance = new DatabaseSync(dbPath)
  dbInstance.exec('PRAGMA foreign_keys = ON;')
  initSchema(dbInstance)
  return dbInstance
}

export function resetDbForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close()
    } catch {
      // ignore
    }
    dbInstance = null
  }
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      settings_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      email TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      hashed_password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT,
      description TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, name)
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      code TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      description TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(organization_id, name)
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
      project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
      uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      filename TEXT NOT NULL,
      file_extension TEXT NOT NULL,
      mime_type TEXT,
      file_size_bytes INTEGER NOT NULL,
      sha256_hash TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      document_type TEXT NOT NULL DEFAULT 'other',
      author TEXT,
      document_date TEXT,
      page_count INTEGER,
      status TEXT NOT NULL DEFAULT 'uploaded',
      error_message TEXT,
      current_version INTEGER NOT NULL DEFAULT 1,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_docs_org_status ON documents(organization_id, status);
    CREATE INDEX IF NOT EXISTS idx_docs_org_hash ON documents(organization_id, sha256_hash);

    CREATE TABLE IF NOT EXISTS document_versions (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      sha256_hash TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      change_summary TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      UNIQUE(document_id, version_number)
    );

    CREATE TABLE IF NOT EXISTS document_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL DEFAULT 1,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      token_count INTEGER NOT NULL DEFAULT 0,
      page_number INTEGER,
      section_title TEXT,
      heading_path TEXT,
      source_location TEXT,
      embedding_model TEXT,
      vector_dimension INTEGER,
      vector_point_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      UNIQUE(document_id, version_number, chunk_index)
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_org_doc ON document_chunks(organization_id, document_id);

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'ask',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      intent TEXT,
      retrieval_mode TEXT,
      insufficient_evidence INTEGER NOT NULL DEFAULT 0,
      model_name TEXT,
      latency_ms INTEGER,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS citations (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      chunk_id TEXT REFERENCES document_chunks(id) ON DELETE SET NULL,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      document_title TEXT NOT NULL,
      page_number INTEGER,
      section_title TEXT,
      passage TEXT NOT NULL,
      document_date TEXT,
      relevance_score REAL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_usage (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      operation TEXT NOT NULL,
      provider TEXT NOT NULL,
      model_name TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'success',
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT,
      user_id TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS historical_events (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      event_date TEXT,
      document_date TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_relationships (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      source_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      target_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
      relationship_type TEXT NOT NULL,
      supporting_evidence TEXT NOT NULL,
      verification_status TEXT NOT NULL DEFAULT 'unverified',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contradictions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      doc_a_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      doc_b_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      statement_a TEXT NOT NULL,
      statement_b TEXT NOT NULL,
      explanation TEXT NOT NULL,
      resolution_status TEXT NOT NULL DEFAULT 'needs_investigation',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_gaps (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
      gap_type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS extracted_entities (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      description TEXT,
      extraction_method TEXT NOT NULL DEFAULT 'deterministic',
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, name, entity_type)
    );

    CREATE TABLE IF NOT EXISTS graph_edges (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      source_entity_id TEXT NOT NULL REFERENCES extracted_entities(id) ON DELETE CASCADE,
      target_entity_id TEXT NOT NULL REFERENCES extracted_entities(id) ON DELETE CASCADE,
      relationship_type TEXT NOT NULL,
      supporting_evidence TEXT NOT NULL,
      source_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      extraction_method TEXT NOT NULL DEFAULT 'deterministic',
      verification_status TEXT NOT NULL DEFAULT 'unverified',
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, source_entity_id, target_entity_id, relationship_type, source_document_id)
    );

    CREATE TABLE IF NOT EXISTS evaluation_records (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      run_name TEXT NOT NULL,
      retrieval_mode TEXT NOT NULL,
      metrics_json TEXT NOT NULL DEFAULT '{}',
      config_json TEXT NOT NULL DEFAULT '{}',
      dataset_size INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS proactive_discoveries (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      source_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      related_document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      relevance_score REAL NOT NULL,
      explanation TEXT NOT NULL,
      shared_terms_json TEXT NOT NULL DEFAULT '[]',
      differences_json TEXT NOT NULL DEFAULT '[]',
      supporting_passage TEXT NOT NULL,
      source_location TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, source_document_id, related_document_id)
    );
  `)
}

export function checkDbHealth(): { status: string; dialect?: string; error?: string } {
  try {
    const db = getDb()
    db.prepare('SELECT 1 AS ok').get()
    return { status: 'ok', dialect: 'node:sqlite' }
  } catch (err) {
    return { status: 'error', error: err instanceof Error ? err.message : String(err) }
  }
}
