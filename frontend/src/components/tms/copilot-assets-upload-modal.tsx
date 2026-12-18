"use client";

import Alert from "@/components/common/alert";
import Button from "@/components/common/button";
import Modal from "@/components/common/modal";
import CopilotAssetsUploadZone from "@/components/tms/copilot-assets-upload-zone";
import type { CopilotAssetsUploadModalProps } from "@/components/tms/types";
import { text } from "@/constants/text";

export default function CopilotAssetsUploadModal({
  open,
  onClose,
  file,
  fileInputKey,
  uploading,
  resultMessage,
  resultIsError,
  onFileChange,
  onUpload,
  onInvalidFile,
}: CopilotAssetsUploadModalProps) {
  const copy = text.tms.assetSync;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!uploading) {
          onClose();
        }
      }}
      title={copy.modalTitle}
      subtitle={copy.modalSubtitle}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={uploading} onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button type="button" disabled={uploading || !file} onClick={onUpload}>
            {uploading ? copy.uploading : copy.upload}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 px-4 py-4">
        {resultMessage ? (
          <Alert variant={resultIsError ? "error" : "success"}>{resultMessage}</Alert>
        ) : null}
        <CopilotAssetsUploadZone
          file={file}
          fileInputKey={fileInputKey}
          disabled={uploading}
          onFileChange={onFileChange}
          onInvalidFile={onInvalidFile}
        />
      </div>
    </Modal>
  );
}