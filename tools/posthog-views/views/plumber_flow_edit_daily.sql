-- A re-run of a day rewrites its file under the same key. Only the newest import of each file counts.
SELECT
    t.day AS day,
    t.flow_id AS flow_id,
    t.user_id AS user_id,
    t.operation AS operation,
    t.edits AS edits,
    t.first_edit_at AS first_edit_at,
    t.last_edit_at AS last_edit_at
FROM amazons3.plumber_prod_silver.flow_edit_daily AS t
INNER JOIN (
    SELECT _file_name, max(_file_modified_at) AS newest
    FROM amazons3.plumber_prod_silver.flow_edit_daily
    GROUP BY _file_name
) AS f ON f._file_name = t._file_name AND f.newest = t._file_modified_at
