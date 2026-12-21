ALTER TABLE visitors ADD COLUMN geo_accuracy REAL;

UPDATE visitors
SET
    geo_accuracy = CAST(json_extract(geolocation, '$.accuracy') AS REAL),
    geolocation = json_remove(geolocation, '$.accuracy')
WHERE json_valid(geolocation)
  AND json_type(geolocation) = 'object'
  AND json_type(geolocation, '$.accuracy') IN ('integer', 'real');
