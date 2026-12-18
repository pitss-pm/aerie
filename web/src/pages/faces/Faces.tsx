// Faces: the face library and person search view. Without a selected person
// it shows the library hero, stats, search and person cards with add, rename
// and delete actions. Opening a person keeps the selection in the address bar
// (/faces?person=<id> or /faces/<id>) so reloads, shared links and Back work.
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Popconfirm,
  Skeleton,
  Space,
} from "antd";
import {
  DeleteOutlined,
  EditOutlined,
  IdcardOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useDocumentTitle } from "../../hooks/useDocumentTitle";
import FaceThumb from "./FaceAvatar";
import { EnrollPersonModal, RenamePersonModal } from "./FaceDialogs";
import FaceSearch from "./FaceSearch";
import {
  cameraName,
  faceDisplayName,
  faceIsUnknown,
  faceSeenAgo,
  faceWhenText,
  filterPeople,
  libraryStats,
  openPersonLink,
} from "./model";
import { deletePerson, useFaceLibrary, useUiConfig } from "./useFaces";
import type { PersonSummary } from "./types";
import "./faces.css";

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function PersonCard({
  person,
  ui,
  nowMs,
  deleting,
  onRename,
  onDelete,
}: {
  person: PersonSummary;
  ui: ReturnType<typeof useUiConfig>;
  nowMs: number;
  deleting: boolean;
  onRename: () => void;
  onDelete: () => Promise<void>;
}) {
  const name = faceDisplayName(person);
  const unknown = faceIsUnknown(person);
  const cameras = person.cameras ?? [];
  const to = openPersonLink(person.id);
  return (
    <article className="faces-card" aria-label={`Person ${name}`}>
      <Link to={to} className="faces-card-main" aria-label={`Open ${name}`}>
        <FaceThumb person={person} className="faces-card-thumb" />
        <div className="faces-card-copy">
          <div className="faces-card-head">
            <h2 className="faces-card-name">{name}</h2>
            <span className={`faces-badge ${unknown ? "is-unknown" : "is-known"}`}>
              {unknown ? "Unknown" : "Known"}
            </span>
          </div>
          <p className="faces-card-meta">
            <span>
              {person.face_count} {person.face_count === 1 ? "face" : "faces"}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {person.event_count} {person.event_count === 1 ? "event" : "events"}
            </span>
          </p>
          <p className="faces-card-seen">
            <span>Last seen {faceSeenAgo(person.last_seen, nowMs, ui)}</span>
            <span className="faces-card-when">{faceWhenText(person.last_seen, ui)}</span>
          </p>
        </div>
      </Link>
      <div className="faces-card-foot">
        <div className="faces-cams" aria-label={`Cameras for ${name}`}>
          {cameras.length > 0 ? (
            cameras.map((camera) => (
              <span key={camera} className="faces-cam-chip">
                <VideoCameraOutlined aria-hidden="true" /> {cameraName(camera)}
              </span>
            ))
          ) : (
            <span className="faces-card-nocam">No cameras yet</span>
          )}
        </div>
        <div className="faces-card-actions">
          <Button
            size="small"
            type="text"
            icon={<EditOutlined aria-hidden="true" />}
            onClick={onRename}
            aria-label={`Rename ${name}`}
          >
            Rename
          </Button>
          <Popconfirm
            title={`Delete ${name}?`}
            description="This removes the saved face and its clusters from the library."
            okText="Delete"
            cancelText="Cancel"
            okButtonProps={{ danger: true, loading: deleting }}
            onConfirm={onDelete}
          >
            <Button
              size="small"
              type="text"
              danger
              icon={<DeleteOutlined aria-hidden="true" />}
              loading={deleting}
              aria-label={`Delete ${name}`}
            >
              Delete
            </Button>
          </Popconfirm>
        </div>
      </div>
    </article>
  );
}

export default function Faces() {
  useDocumentTitle("Faces - Aerie");
  const navigate = useNavigate();
  const params = useParams<{ personId?: string }>();
  const [searchParams] = useSearchParams();
  const selectedId = (params.personId ?? searchParams.get("person") ?? "").trim() || undefined;

  const ui = useUiConfig();
  const library = useFaceLibrary(!selectedId);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [deletingId, setDeletingId] = useState<string>();
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<PersonSummary>();
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Keep "last seen" relative times fresh while the library is open.
  useEffect(() => {
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setActionError(undefined);
  }, [selectedId]);

  const backToLibrary = useCallback(() => {
    navigate("/faces");
  }, [navigate]);

  const people = library.data;
  const stats = useMemo(() => (people ? libraryStats(people) : undefined), [people]);
  const filtered = useMemo(() => (people ? filterPeople(people, query) : []), [people, query]);

  const handleDelete = async (person: PersonSummary) => {
    setDeletingId(person.id);
    setActionError(undefined);
    setStatus(undefined);
    try {
      await deletePerson(person.id);
      setStatus(`Deleted ${faceDisplayName(person)}.`);
      await library.reload();
    } catch (err) {
      setActionError(messageOf(err, "The person could not be deleted."));
    } finally {
      setDeletingId(undefined);
    }
  };

  const handleEnrolled = (name: string) => {
    setStatus(`Added ${name}.`);
    setActionError(undefined);
    void library.reload();
  };

  const handleRenamed = (name: string) => {
    setStatus(`Renamed to ${name}.`);
    setActionError(undefined);
    void library.reload();
  };

  if (selectedId) {
    return (
      <div className="faces-page">
        <FaceSearch personId={selectedId} ui={ui} onBack={backToLibrary} />
      </div>
    );
  }

  return (
    <div className="faces-page">
      <header className="faces-hero">
        <div className="faces-hero-art" aria-hidden="true">
          <span className="faces-hero-grid" />
          <span className="faces-ring faces-ring-1" />
          <span className="faces-ring faces-ring-2" />
          <span className="faces-ring faces-ring-3" />
        </div>
        <div className="faces-hero-copy">
          <span className="faces-kicker">
            <IdcardOutlined aria-hidden="true" /> Face recognition
          </span>
          <h1 className="faces-title">Face library</h1>
          <p className="faces-lede">
            People and unknown face clusters seen in detections. Name someone or add a photo so they are recognised,
            then open a person to see their live cameras and recordings.
          </p>
        </div>
        {stats && (
          <dl className="faces-stats" aria-label="Face library summary">
            <div className="faces-stat">
              <dt>Known people</dt>
              <dd>{stats.known}</dd>
            </div>
            <div className="faces-stat">
              <dt>Unknown clusters</dt>
              <dd>{stats.unknown}</dd>
            </div>
            <div className="faces-stat">
              <dt>Faces indexed</dt>
              <dd>{stats.faces}</dd>
            </div>
            <div className="faces-stat">
              <dt>Events indexed</dt>
              <dd>{stats.events}</dd>
            </div>
          </dl>
        )}
      </header>

      <Card size="small" className="faces-toolbar">
        <div className="faces-toolbar-row">
          <Input
            className="faces-search-input"
            prefix={<SearchOutlined aria-hidden="true" />}
            placeholder="Search by name or camera"
            aria-label="Search faces"
            allowClear
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="faces-toolbar-actions">
            <Button
              icon={<ReloadOutlined aria-hidden="true" />}
              onClick={() => void library.reload()}
              loading={library.reloading}
              aria-label="Refresh faces"
            >
              Refresh
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined aria-hidden="true" />}
              onClick={() => {
                setStatus(undefined);
                setActionError(undefined);
                setEnrollOpen(true);
              }}
            >
              Add person
            </Button>
          </div>
        </div>
      </Card>

      {status && (
        <Alert
          className="faces-status"
          type="success"
          showIcon
          closable
          onClose={() => setStatus(undefined)}
          title={
            <span role="status" aria-live="polite">
              {status}
            </span>
          }
        />
      )}
      {actionError && (
        <Alert
          className="faces-action-error"
          type="error"
          showIcon
          closable
          onClose={() => setActionError(undefined)}
          title="The person could not be deleted"
          description={actionError}
        />
      )}

      {library.loading && !library.data && (
        <div className="faces-loading" role="status" aria-live="polite">
          <p className="faces-loading-label">Loading face library…</p>
          <div className="faces-grid faces-grid-loading" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <Card key={i} size="small" className="faces-card faces-card-skeleton">
                <Skeleton active avatar paragraph={{ rows: 2 }} />
              </Card>
            ))}
          </div>
        </div>
      )}

      {library.error && !library.data && (
        <Alert
          className="faces-load-error"
          type="error"
          showIcon
          title="Faces could not be read"
          description={
            <Space wrap size={8} align="center">
              <span>{library.error}</span>
              <Button size="small" onClick={() => void library.reload()} loading={library.reloading}>
                Try again
              </Button>
            </Space>
          }
        />
      )}

      {library.error && library.data && (
        <Alert
          className="faces-stale-error"
          type="warning"
          showIcon
          title="Faces could not be refreshed. Showing the last answer."
          description={
            <Space wrap size={8} align="center">
              <span>{library.error}</span>
              <Button size="small" onClick={() => void library.reload()} loading={library.reloading}>
                Try again
              </Button>
            </Space>
          }
        />
      )}

      {library.data && library.data.length === 0 && (
        <Card className="faces-empty-card">
          <Empty
            image={<IdcardOutlined className="faces-empty-icon" aria-hidden="true" />}
            imageStyle={{ height: 64 }}
            description={
              <div className="faces-empty-copy">
                <p className="faces-empty-title">No faces detected yet</p>
                <p className="faces-empty-text">
                  Faces appear here after detections with people are analysed. You can also add a person with a name and
                  photo to get started.
                </p>
              </div>
            }
          >
            <Button
              type="primary"
              icon={<PlusOutlined aria-hidden="true" />}
              onClick={() => setEnrollOpen(true)}
            >
              Add person
            </Button>
          </Empty>
        </Card>
      )}

      {library.data && library.data.length > 0 && (
        <>
          {filtered.length === 0 ? (
            <Card className="faces-empty-card">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <div className="faces-empty-copy">
                    <p className="faces-empty-title">No faces match “{query.trim()}”</p>
                    <p className="faces-empty-text">Try a different name or camera, or clear the search.</p>
                  </div>
                }
              >
                <Button onClick={() => setQuery("")}>Clear search</Button>
              </Empty>
            </Card>
          ) : (
            <ul className="faces-grid" aria-label="Face library">
              {filtered.map((person) => (
                <li key={person.id}>
                  <PersonCard
                    person={person}
                    ui={ui}
                    nowMs={nowMs}
                    deleting={deletingId === person.id}
                    onRename={() => {
                      setStatus(undefined);
                      setActionError(undefined);
                      setRenameTarget(person);
                    }}
                    onDelete={() => handleDelete(person)}
                  />
                </li>
              ))}
            </ul>
          )}
          <p className="faces-footnote">
            <IdcardOutlined aria-hidden="true" /> Select a person to see live cameras and recordings. Counts combine
            sightings within the Detection page's count window.
          </p>
        </>
      )}

      {/* Kept mounted only while open so a re-render never keeps stale state. */}
      {enrollOpen && (
        <EnrollPersonModal
          open={enrollOpen}
          onClose={() => setEnrollOpen(false)}
          onEnrolled={handleEnrolled}
        />
      )}
      {renameTarget && (
        <RenamePersonModal
          person={renameTarget}
          onClose={() => setRenameTarget(undefined)}
          onRenamed={handleRenamed}
        />
      )}
    </div>
  );
}
