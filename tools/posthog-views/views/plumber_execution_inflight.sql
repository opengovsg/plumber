SELECT
    day,
    flow_id,
    owner_user_id,
    last_app_key,
    last_action_key,
    last_step_status,
    age_bucket,
    count
FROM amazons3.plumber_prod_silver.execution_inflight
