-- The export rewrites current.parquet each night, so only the newest import of the file counts.
SELECT
    t.app_key AS app_key,
    t.action_key AS action_key,
    t.name AS name,
    t.is_trigger AS is_trigger,
    t.is_active AS is_active,
    t.launched_at AS launched_at
FROM amazons3.plumber_prod_silver.action_catalog AS t
INNER JOIN (
    SELECT _file_name, max(_file_modified_at) AS newest
    FROM amazons3.plumber_prod_silver.action_catalog
    GROUP BY _file_name
) AS f ON f._file_name = t._file_name AND f.newest = t._file_modified_at
