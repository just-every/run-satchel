-- Local example only. Apply to an empty Satchel workspace after setup.
WITH clinics(code, position, name) AS (
  VALUES ('CITY', 0, 'Leeds City Centre'),
         ('HEA', 1, 'Headingley'),
         ('CHA', 2, 'Chapel Allerton'),
         ('HOR', 3, 'Horsforth')
)
INSERT OR IGNORE INTO s_practice_areas(code, position, name)
SELECT code, position, name FROM clinics
WHERE NOT EXISTS (SELECT 1 FROM s_firm)
  AND NOT EXISTS (SELECT 1 FROM s_matters);
