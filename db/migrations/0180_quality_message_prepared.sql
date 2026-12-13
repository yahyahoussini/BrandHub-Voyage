-- BrandHub Voyage — 0180 (quality): a message the system wrote for a person to send by hand.
-- A feedback link is never sent by the server: the agent copies the text into WhatsApp or an SMS. 'draft' would read as
-- "still being written" and 'queued' as "the server will send it"; 'prepared' says the text is final and leaves by hand.

ALTER TABLE message_log DROP CONSTRAINT message_log_status_check;
ALTER TABLE message_log ADD CONSTRAINT message_log_status_check CHECK (status IN ('draft','prepared','queued','sent','failed'));

SELECT apply_tenant_security();
