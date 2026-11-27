-- Initial relational schema for Multi-Store Centralized Master Logs
-- Designed for SQLite (MVP) with PostgreSQL-compatible normalization.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  store_name TEXT NOT NULL,
  shop_domain TEXT NOT NULL UNIQUE,
  installation_status TEXT NOT NULL DEFAULT 'connected',
  token_ciphertext TEXT,
  webhook_secret_ciphertext TEXT,
  api_version TEXT NOT NULL DEFAULT '2026-01',
  connected_at_utc TEXT NOT NULL,
  last_synced_at_utc TEXT
);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  source_event_id TEXT,
  category TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  resource_name TEXT,
  action TEXT NOT NULL,
  description TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_attribution_status TEXT NOT NULL,
  source TEXT NOT NULL,
  changed_fields_json TEXT NOT NULL DEFAULT '[]',
  previous_values_json TEXT,
  updated_values_json TEXT,
  diff_status TEXT NOT NULL DEFAULT 'unavailable',
  event_timestamp_utc TEXT NOT NULL,
  received_at_utc TEXT NOT NULL,
  metadata_json TEXT,
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_activities_store_time
  ON activities (store_id, event_timestamp_utc DESC);
CREATE INDEX IF NOT EXISTS idx_activities_category_action
  ON activities (category, action);
CREATE INDEX IF NOT EXISTS idx_activities_actor_type
  ON activities (actor_type);
CREATE INDEX IF NOT EXISTS idx_activities_resource
  ON activities (resource_type, resource_id);

CREATE TABLE IF NOT EXISTS resource_snapshots (
  store_id TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  PRIMARY KEY (store_id, resource_type, resource_id),
  FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  store_id TEXT,
  topic_or_source TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  received_at_utc TEXT NOT NULL,
  processing_status TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  UNIQUE (store_id, delivery_id)
);

CREATE TABLE IF NOT EXISTS dead_letter_events (
  id TEXT PRIMARY KEY,
  store_id TEXT,
  source TEXT NOT NULL,
  topic TEXT NOT NULL,
  delivery_id TEXT,
  raw_payload_json TEXT NOT NULL,
  error_message TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  failed_at_utc TEXT NOT NULL,
  replayed_at_utc TEXT
);
