-- Contas e sessões
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT, google_sub TEXT UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, terms_at INTEGER
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE tokens (
  hash TEXT PRIMARY KEY, purpose TEXT NOT NULL, user_id TEXT, data TEXT, expires_at INTEGER NOT NULL
);
CREATE TABLE attempts (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at INTEGER NOT NULL);

-- Empresas e acesso
CREATE TABLE companies (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, team_access INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE members (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL, perms TEXT, employee_id TEXT, version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
  PRIMARY KEY (company_id, user_id)
);
CREATE INDEX members_user ON members(user_id);
CREATE TABLE invites (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  email TEXT NOT NULL, role TEXT NOT NULL, perms TEXT, employee_id TEXT, created_by TEXT NOT NULL, expires_at INTEGER NOT NULL
);

-- Dados das empresas. "seq" cresce por empresa e é o cursor da sincronização.
CREATE TABLE records (
  company_id TEXT NOT NULL, tbl TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, seq INTEGER NOT NULL,
  PRIMARY KEY (company_id, tbl, id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX records_seq ON records(company_id, seq);
CREATE TABLE applied_ops (company_id TEXT NOT NULL, op_id TEXT NOT NULL, error TEXT, at INTEGER NOT NULL, PRIMARY KEY (company_id, op_id)) WITHOUT ROWID;
CREATE INDEX applied_at ON applied_ops(at);
CREATE TABLE audit (
  company_id TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL,
  tbl TEXT NOT NULL, rec_id TEXT NOT NULL, action TEXT NOT NULL, changes TEXT NOT NULL, PRIMARY KEY (company_id, id)
) WITHOUT ROWID;
CREATE INDEX audit_at ON audit(company_id, at DESC);
CREATE INDEX audit_rec ON audit(company_id, tbl, rec_id, at DESC);
-- Trava otimista: inserir ok = 0 aborta o lote inteiro quando outro aparelho gravou no meio do caminho.
CREATE TABLE seq_guard (ok INTEGER NOT NULL CHECK (ok = 1));

-- Comprovantes, fotos e documentos (usado quando não há bucket R2 configurado)
CREATE TABLE files (
  company_id TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, body BLOB, uploaded_by TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY (company_id, id)
);
