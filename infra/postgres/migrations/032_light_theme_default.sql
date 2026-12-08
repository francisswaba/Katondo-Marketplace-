-- 032: Katondo opens in light mode by default (people can still choose dark or "use device setting").
-- People who never opened the appearance setting are stored as 'system'; move them to 'light' so they
-- get the same default. Anyone who chose dark keeps it.
ALTER TABLE user_preferences ALTER COLUMN theme SET DEFAULT 'light';
UPDATE user_preferences SET theme = 'light' WHERE theme = 'system';
