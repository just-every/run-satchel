-- An archived provider review is historical evidence. Only a review made
-- on this installation can authorize outbound staff reminder mail.
CREATE TABLE s_staff_reminder_mail_authority (
 review_id TEXT PRIMARY KEY REFERENCES s_provider_reviews(id)
);
