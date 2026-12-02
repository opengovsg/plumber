SELECT
    day,
    flow_id,
    user_id,
    operation,
    edits,
    first_edit_at,
    last_edit_at
FROM amazons3.plumber_prod_silver.flow_edit_daily
