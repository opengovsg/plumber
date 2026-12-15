-- A row's current state is its row with the latest day, then the latest updated_at.
-- IMPORTANT: argMax skips NULL values, so it would keep a value the latest row cleared. LIMIT 1 BY keeps the whole row.
SELECT
    flow_id,
    owner_user_id,
    creator_user_id,
    creation_path,
    template_id,
    duplicated_from_flow_id,
    created_at,
    updated_at,
    published_at,
    is_active,
    deleted_at,
    created_by_ai,
    ai_trace_id
FROM amazons3.plumber_prod_silver.flow_stage
ORDER BY flow_id, day DESC, updated_at DESC
LIMIT 1 BY flow_id
