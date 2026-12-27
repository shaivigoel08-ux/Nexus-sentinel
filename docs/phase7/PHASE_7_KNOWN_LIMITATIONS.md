# NEXUS SENTINEL — Phase 7 Known Limitations

1. **Neon `alembic_version` Table Empty on Child Branch**: `phase7-concurrency-test` (`neondb`) contains all `26` tables, but `alembic_version` has `0` rows (left unmodified in Phase 7). Live Alembic migration execution against Neon remains deferred until after Phase 8.
2. **Production DB & Deployment (Deferred)**: Production migrations, Render/Vercel deployment, and live Neon testing are deferred until after Phase 8.
3. **ORM Append-Only Audit**: `Phase5AuditEvent` immutability is enforced at the SQLAlchemy ORM listener level, not via database-role permissions or cryptographic hash chains.
4. **Shared Analyst Key**: Authentication uses a single shared `X-Analyst-Token`; multi-user RBAC is not implemented.
