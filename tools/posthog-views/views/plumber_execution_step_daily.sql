-- A day is written provisionally, then rewritten as final under the same key. Only the newest import of each file counts.
SELECT
    t.day AS day,
    t.flow_id AS flow_id,
    t.step_id AS step_id,
    t.owner_user_id AS owner_user_id,
    t.app_key AS app_key,
    t.action_key AS action_key,
    t.test_run AS test_run,
    t.status AS status,
    t.error_kind AS error_kind,
    t.retried AS retried,
    t.count AS count
FROM amazons3.plumber_prod_silver.execution_step_daily AS t
INNER JOIN (
    SELECT _file_name, max(_file_modified_at) AS newest
    FROM amazons3.plumber_prod_silver.execution_step_daily
    GROUP BY _file_name
) AS f ON f._file_name = t._file_name AND f.newest = t._file_modified_at
