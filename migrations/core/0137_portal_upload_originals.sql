-- A filed upload keeps its receipt and review history. The document keeps the original bytes.
DROP TRIGGER s_request_upload_once;
UPDATE s_request_uploads AS upload SET content_base64=''
WHERE review='accepted' AND content_base64<>'' AND (
 EXISTS(SELECT 1 FROM s_document_versions v WHERE v.document_id=upload.document_id AND v.sha256=upload.sha256
  AND v.size=upload.size AND v.content_base64=upload.content_base64)
 OR EXISTS(SELECT 1 FROM s_documents d WHERE d.id=upload.document_id AND d.erased_at IS NOT NULL)
);
CREATE TRIGGER s_request_upload_once BEFORE UPDATE ON s_request_uploads
WHEN OLD.review<>'submitted' OR NEW.id IS NOT OLD.id OR NEW.request_id IS NOT OLD.request_id
 OR NEW.uploader_email IS NOT OLD.uploader_email OR NEW.name IS NOT OLD.name OR NEW.mime IS NOT OLD.mime
 OR NEW.size IS NOT OLD.size OR NEW.sha256 IS NOT OLD.sha256 OR NEW.uploaded_at IS NOT OLD.uploaded_at
 OR (NEW.content_base64 IS NOT OLD.content_base64 AND NOT (
  NEW.review='accepted' AND NEW.content_base64='' AND EXISTS(
   SELECT 1 FROM s_document_versions v WHERE v.document_id=NEW.document_id AND v.sha256=OLD.sha256
    AND v.size=OLD.size AND v.content_base64=OLD.content_base64
  )
 ))
BEGIN SELECT RAISE(ABORT,'constraint: an uploaded original is final and reviewed once'); END;
