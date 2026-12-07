-- 0010: reserved for the sends migration being written in parallel.
--
-- The loader refuses a gap in the numbers, and 0011 was written while 0010
-- was still in another branch. When that 0010 lands, delete this file; no
-- database has run it (none existed when it was written).

select 1;
