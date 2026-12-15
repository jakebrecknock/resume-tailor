-- Application details: birthday and yes/no answers (work authorization, sponsorship...) as JSON.
-- Used only by the page to warn when a posting's hard requirements don't fit; never sent to Claude.
ALTER TABLE user_data ADD COLUMN elig TEXT NOT NULL DEFAULT '{}';
