// Dialogs for the Face library: adding a person with an optional photo
// (read as a data URL) and renaming a person or unknown cluster. Each handles
// its own validation, loading, error and success states honestly.
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Alert, Button, Input, Modal } from "antd";
import { PictureOutlined, PlusOutlined, SaveOutlined } from "@ant-design/icons";
import {
  FACE_NAME_MAX,
  faceDisplayName,
  readFileAsDataUrl,
  validateFaceImage,
  validatePersonName,
} from "./model";
import { enrollPerson, renamePerson } from "./useFaces";
import type { PersonSummary } from "./types";

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function EnrollPersonModal({
  open,
  onClose,
  onEnrolled,
}: {
  open: boolean;
  onClose: () => void;
  onEnrolled: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const [image, setImage] = useState<string>();
  const [imageName, setImageName] = useState("");
  const [fileError, setFileError] = useState<string>();
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const aliveRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Every opening starts from a clean form.
  useEffect(() => {
    if (!open) return;
    setName("");
    setImage(undefined);
    setImageName("");
    setFileError(undefined);
    setError(undefined);
    setSubmitting(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [open]);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setFileError(undefined);
    if (!file) return;
    const invalid = validateFaceImage(file);
    if (invalid) {
      setFileError(invalid);
      setImage(undefined);
      setImageName("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    try {
      const url = await readFileAsDataUrl(file);
      if (!aliveRef.current) return;
      setImage(url);
      setImageName(file.name || "photo");
    } catch (err) {
      if (!aliveRef.current) return;
      setFileError(messageOf(err, "The photo could not be read. Choose another image."));
      setImage(undefined);
      setImageName("");
    }
  };

  const removePhoto = () => {
    setImage(undefined);
    setImageName("");
    setFileError(undefined);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const close = () => {
    if (!submitting) onClose();
  };

  const submit = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (submitting) return;
    const nameError = validatePersonName(name);
    if (nameError) {
      setError(nameError);
      return;
    }
    setSubmitting(true);
    setError(undefined);
    try {
      const trimmed = name.trim();
      const payload: { name: string; image?: string } = { name: trimmed };
      if (image) payload.image = image;
      await enrollPerson(payload);
      if (!aliveRef.current) return;
      onEnrolled(trimmed);
      onClose();
    } catch (err) {
      if (!aliveRef.current) return;
      setError(messageOf(err, "The person could not be added."));
    } finally {
      if (aliveRef.current) setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Add person"
      onCancel={close}
      maskClosable={!submitting}
      closable={!submitting}
      footer={null}
      width={480}
      className="faces-modal"
    >
      <form className="faces-form" onSubmit={submit} noValidate aria-label="Add person">
        {error && (
          <Alert
            className="faces-form-error"
            type="error"
            showIcon
            title={name.trim() === "" ? "Enter a name" : "The person could not be added"}
            description={error}
          />
        )}
        <div className="faces-field">
          <label htmlFor="face-enroll-name" className="faces-label">
            Name
          </label>
          <Input
            id="face-enroll-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            placeholder="e.g. Alex"
            maxLength={FACE_NAME_MAX}
            disabled={submitting}
            autoFocus
            aria-label="Name"
            aria-invalid={error && name.trim() === "" ? true : undefined}
          />
          <p className="faces-field-help">The name shown in the library, on live counts and on events.</p>
        </div>
        <div className="faces-field">
          <span className="faces-label">Photo (optional)</span>
          <div className="faces-upload-row">
            <label htmlFor="face-enroll-photo" className="faces-upload">
              <PictureOutlined aria-hidden="true" />
              <span>{image ? "Change photo" : "Choose a photo"}</span>
            </label>
            <input
              ref={fileInputRef}
              id="face-enroll-photo"
              className="faces-file-input"
              type="file"
              accept="image/jpeg,image/png"
              onChange={(e) => void onFile(e)}
              disabled={submitting}
              aria-label="Face photo"
            />
            {image && (
              <div className="faces-upload-preview">
                <img src={image} alt="Selected face preview" />
                <div className="faces-upload-preview-copy">
                  <span className="faces-upload-name">{imageName}</span>
                  <Button size="small" type="text" onClick={removePhoto} disabled={submitting}>
                    Remove photo
                  </Button>
                </div>
              </div>
            )}
          </div>
          <p className="faces-field-help">
            JPEG or PNG, up to 8 MB. A clear, front-facing photo helps recognition. Without a photo, the name is saved
            as a new person you can match from the library later.
          </p>
          {fileError && (
            <p className="faces-field-error" role="alert">
              {fileError}
            </p>
          )}
        </div>
        <div className="faces-modal-actions">
          <Button onClick={close} disabled={submitting}>
            Cancel
          </Button>
          <Button type="primary" htmlType="submit" loading={submitting} icon={<PlusOutlined aria-hidden="true" />}>
            Add person
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function RenamePersonModal({
  person,
  onClose,
  onRenamed,
}: {
  person?: PersonSummary;
  onClose: () => void;
  onRenamed: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!person) return;
    setName(person.name ?? "");
    setError(undefined);
    setSubmitting(false);
  }, [person]);

  const close = () => {
    if (!submitting) onClose();
  };

  const submit = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (!person || submitting) return;
    const nameError = validatePersonName(name);
    if (nameError) {
      setError(nameError);
      return;
    }
    setSubmitting(true);
    setError(undefined);
    try {
      const trimmed = name.trim();
      await renamePerson(person.id, trimmed);
      if (!aliveRef.current) return;
      onRenamed(trimmed);
      onClose();
    } catch (err) {
      if (!aliveRef.current) return;
      setError(messageOf(err, "The person could not be renamed."));
    } finally {
      if (aliveRef.current) setSubmitting(false);
    }
  };

  const unknown = !!person && (!person.known || (person.name ?? "").trim() === "");

  return (
    <Modal
      open={!!person}
      title="Rename person"
      onCancel={close}
      maskClosable={!submitting}
      closable={!submitting}
      footer={null}
      width={440}
      className="faces-modal"
    >
      <form className="faces-form" onSubmit={submit} noValidate aria-label="Rename person">
        {error && (
          <Alert
            className="faces-form-error"
            type="error"
            showIcon
            title={name.trim() === "" ? "Enter a name" : "The person could not be renamed"}
            description={error}
          />
        )}
        {person && (
          <p className="faces-form-context">
            {unknown
              ? "Name this unknown cluster so it is recognised as a known person."
              : `Renaming ${faceDisplayName(person)} updates how they appear in the library and on events.`}
          </p>
        )}
        <div className="faces-field">
          <label htmlFor="face-rename-name" className="faces-label">
            Name
          </label>
          <Input
            id="face-rename-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            placeholder="e.g. Alex"
            maxLength={FACE_NAME_MAX}
            disabled={submitting}
            autoFocus
            aria-label="Name"
          />
        </div>
        <div className="faces-modal-actions">
          <Button onClick={close} disabled={submitting}>
            Cancel
          </Button>
          <Button type="primary" htmlType="submit" loading={submitting} icon={<SaveOutlined aria-hidden="true" />}>
            Save name
          </Button>
        </div>
      </form>
    </Modal>
  );
}
