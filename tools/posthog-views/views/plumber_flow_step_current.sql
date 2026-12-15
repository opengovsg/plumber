-- A row's current state is its row with the latest day, then the latest updated_at.
-- IMPORTANT: argMax skips NULL values, so it would keep a value the latest row cleared. LIMIT 1 BY keeps the whole row.
SELECT
    step_id,
    flow_id,
    position,
    app_key,
    action_key,
    step_type,
    resource_id,
    connection_id,
    status,
    created_at,
    updated_at,
    deleted_at,
    updated_by_user_id,
    ai_tools,
    has_setup_guide_config,
    shows_setup_guide,
    has_step_name,
    if_then_end_step_id,
    approval_reject_step_id,
    parameters_version
FROM amazons3.plumber_prod_silver.flow_step
ORDER BY step_id, day DESC, updated_at DESC
LIMIT 1 BY step_id
