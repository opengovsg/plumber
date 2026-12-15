-- The export rewrites current.parquet each night, so only the newest import of the file counts.
SELECT
    t.table_name AS table_name,
    t.data_through AS data_through,
    t.history_from AS history_from,
    t.has_all_history AS has_all_history,
    t.checked_at AS checked_at
FROM amazons3.plumber_prod_silver.pipeline_status AS t
INNER JOIN (
    SELECT _file_name, max(_file_modified_at) AS newest
    FROM amazons3.plumber_prod_silver.pipeline_status
    GROUP BY _file_name
) AS f ON f._file_name = t._file_name AND f.newest = t._file_modified_at
