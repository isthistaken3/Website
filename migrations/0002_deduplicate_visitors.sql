UPDATE visitors
SET visits = 1
WHERE visits IS NULL OR visits < 1;

UPDATE visitors
SET visits = (
  SELECT SUM(duplicate.visits)
  FROM visitors AS duplicate
  WHERE duplicate.visitor_id = visitors.visitor_id
)
WHERE visitor_id IS NOT NULL
  AND rowid = (
    SELECT MIN(keeper.rowid)
    FROM visitors AS keeper
    WHERE keeper.visitor_id = visitors.visitor_id
  );

DELETE FROM visitors
WHERE visitor_id IS NOT NULL
  AND rowid <> (
    SELECT MIN(keeper.rowid)
    FROM visitors AS keeper
    WHERE keeper.visitor_id = visitors.visitor_id
  );

CREATE UNIQUE INDEX visitors_visitor_id_unique
ON visitors(visitor_id);
