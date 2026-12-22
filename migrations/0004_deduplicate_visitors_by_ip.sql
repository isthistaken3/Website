UPDATE visitors
SET ip = CASE
  WHEN lower(trim(ip)) = 'unknown' THEN 'Unknown'
  ELSE lower(trim(ip))
END
WHERE ip IS NOT NULL;

UPDATE visitors
SET visits = (
  SELECT SUM(COALESCE(duplicate.visits, 1))
  FROM visitors AS duplicate
  WHERE duplicate.ip = visitors.ip
)
WHERE ip IS NOT NULL
  AND ip <> ''
  AND ip <> 'Unknown'
  AND rowid = (
    SELECT MIN(keeper.rowid)
    FROM visitors AS keeper
    WHERE keeper.ip = visitors.ip
  );

DELETE FROM visitors
WHERE ip IS NOT NULL
  AND ip <> ''
  AND ip <> 'Unknown'
  AND rowid <> (
    SELECT MIN(keeper.rowid)
    FROM visitors AS keeper
    WHERE keeper.ip = visitors.ip
  );

CREATE UNIQUE INDEX visitors_ip_unique
ON visitors(ip)
WHERE ip IS NOT NULL AND ip <> '' AND ip <> 'Unknown';
