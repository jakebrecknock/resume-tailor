-- Personal websites are no longer part of the tool. Remove their table and the subscription date.
DROP TABLE IF EXISTS sites;
ALTER TABLE users DROP COLUMN site_until;
