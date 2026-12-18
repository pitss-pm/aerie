// FaceSearch is the person view of the Faces page: a back button and person
// header, live camera tiles on top (MsePlayer with an honest thumbnail
// fallback) and the person's recordings newest first with clip playback,
// downloads, snapshot, Playback and Events links.
import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Card, Modal, Skeleton, Space, Spin, Tag } from "antd";
import {
  ArrowLeftOutlined,
  CameraOutlined,
  DownloadOutlined,
  IdcardOutlined,
  PlayCircleFilled,
  PlayCircleOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import MsePlayer from "../../components/MsePlayer";
import { useHlsPlayer } from "../../hooks/useHlsPlayer";
import type { UiConfig } from "../events/format";
import FaceThumb from "./FaceAvatar";
import {
  cameraName,
  faceDateText,
  faceDisplayName,
  faceEventsLink,
  faceIsUnknown,
  faceLiveLink,
  facePlaybackLink,
  faceSeenAgo,
  faceTimeText,
  faceWhenText,
  formatScore,
  recordingDuration,
  sortRecordingsNewestFirst,
} from "./model";
import { useFaceDetail } from "./useFaces";
import type { FaceLive, FaceRecording } from "./types";

function LiveTile({ item, ui, nowMs }: { item: FaceLive; ui: UiConfig; nowMs: number }) {
  const pretty = cameraName(item.camera);
  const [mseState, setMseState] = useState("connecting");
  const [mseDetail, setMseDetail] = useState<string>();
  const [thumbFailed, setThumbFailed] = useState(false);
  const onState = useCallback((state: string, detail?: string) => {
    setMseState(state);
    setMseDetail(detail);
  }, []);
  const failed = mseState === "error";
  const thumbUrl = item.thumbnail_url?.trim();

  return (
    <article className="faces-live-card" aria-label={`Live on ${pretty}`}>
      <div className="faces-live-stage">
        {failed ? (
          <div className="faces-live-fallback">
            {thumbUrl && !thumbFailed ? (
              <img
                className="faces-live-fallback-img"
                src={thumbUrl}
                alt=""
                onError={() => setThumbFailed(true)}
              />
            ) : (
              <span className="faces-live-fallback-icon" aria-hidden="true">
                <VideoCameraOutlined />
              </span>
            )}
            <div className="faces-live-fallback-copy">
              <p className="faces-live-fallback-title">Live video is not available here</p>
              <p className="faces-live-fallback-text">
                {mseDetail || "Open Live to watch this camera's stream."}
              </p>
            </div>
          </div>
        ) : (
          <>
            {thumbUrl && !thumbFailed && (
              <img
                className="faces-live-backdrop"
                src={thumbUrl}
                alt=""
                aria-hidden="true"
                onError={() => setThumbFailed(true)}
              />
            )}
            <MsePlayer
              camera={item.camera}
              label={`${pretty} live stream`}
              onState={onState}
              className="faces-live-video"
              style={{ position: "relative", zIndex: 1, background: "transparent", objectFit: "cover" }}
            />
          </>
        )}
        <div className="faces-live-overlay">
          <span className="faces-live-name">{pretty}</span>
          <span className="faces-live-badge">
            <span className="faces-live-dot" aria-hidden="true" /> Live now
          </span>
        </div>
      </div>
      <div className="faces-live-foot">
        <span className="faces-live-seen">Last seen {faceSeenAgo(item.last_seen, nowMs, ui)}</span>
        <Link className="faces-live-link" to={faceLiveLink(item.camera)}>
          Open in Live
        </Link>
      </div>
    </article>
  );
}

function FaceClipPlayer({ recording, ui }: { recording: FaceRecording; ui: UiConfig }) {
  const vod = recording.vod_url?.trim() || null;
  const clip = recording.clip_url?.trim() || null;
  const [mp4, setMp4] = useState(!vod);
  const player = useHlsPlayer(mp4 ? null : vod);
  const [mp4Error, setMp4Error] = useState<string>();
  const pretty = cameraName(recording.camera);
  const poster = recording.snapshot_url || recording.thumbnail_url || undefined;

  useEffect(() => {
    if (!mp4 && vod && player.state === "error") setMp4(true);
  }, [mp4, vod, player.state]);

  const videoStyle = {
    width: "100%",
    maxHeight: 420,
    display: "block",
    background: "#000",
    borderRadius: 12,
  };

  if (mp4) {
    if (!clip) {
      return (
        <Alert
          className="faces-clip-unavailable"
          type="info"
          showIcon
          title="Clip is not available for this recording yet."
          description={
            vod && player.error
              ? `The seekable clip could not be started (${player.error}) and no MP4 download stream was provided.`
              : "No video URL was provided for this recording. Try the event in Events or open Playback at this time."
          }
        />
      );
    }
    return (
      <div className="faces-clip-player">
        {vod && (
          <Alert
            className="faces-clip-fallback-note"
            type="warning"
            showIcon
            title="Seekable playback is not available for this clip."
            description="Playing the download stream instead; seeking may not work."
          />
        )}
        {mp4Error && <Alert type="error" showIcon title="The clip cannot be played" description={mp4Error} />}
        <video
          controls
          playsInline
          preload="metadata"
          data-clip-player="mp4"
          src={clip}
          poster={poster}
          aria-label={`Clip from ${pretty} at ${faceWhenText(recording.start_time, ui)}`}
          onError={() => setMp4Error("The clip download stream could not be played.")}
          style={videoStyle}
        />
      </div>
    );
  }

  return (
    <div className="faces-clip-player">
      <div className="faces-clip-stage">
        <video
          key={vod}
          ref={player.videoRef}
          controls
          playsInline
          muted
          preload="auto"
          data-clip-player="vod"
          data-vod-src={vod}
          poster={poster}
          aria-label={`Clip from ${pretty} at ${faceWhenText(recording.start_time, ui)}`}
          style={videoStyle}
        />
        {player.state === "loading" && (
          <div className="faces-clip-loading">
            <Spin />
            <span className="sr-only">Loading clip…</span>
          </div>
        )}
      </div>
    </div>
  );
}

function RecordingCard({
  recording,
  ui,
  onPlay,
}: {
  recording: FaceRecording;
  ui: UiConfig;
  onPlay: () => void;
}) {
  const pretty = cameraName(recording.camera);
  const thumb = recording.thumbnail_url || recording.snapshot_url;
  const snapshotHref = recording.snapshot_url || recording.thumbnail_url;
  const [thumbFailed, setThumbFailed] = useState(false);
  const canPlay = !!(recording.clip_url || recording.vod_url);
  const when = faceWhenText(recording.start_time, ui);
  const startTime = faceTimeText(recording.start_time, ui);
  const endTime = recording.end_time ? faceTimeText(recording.end_time, ui) : "ongoing";

  return (
    <article className="faces-recording-card" aria-label={`Recording on ${pretty} at ${when}`}>
      <div className="faces-recording-thumb-wrap">
        {thumb && !thumbFailed ? (
          <img
            className="faces-recording-thumb"
            src={thumb}
            alt=""
            loading="lazy"
            onError={() => setThumbFailed(true)}
          />
        ) : (
          <span className="faces-recording-thumb faces-thumb-fallback" aria-hidden="true">
            <VideoCameraOutlined />
          </span>
        )}
        {canPlay && (
          <span className="faces-recording-play-badge" aria-hidden="true">
            <PlayCircleFilled />
          </span>
        )}
      </div>
      <div className="faces-recording-copy">
        <div className="faces-recording-head">
          <h3 className="faces-recording-camera">{pretty}</h3>
          <span className="faces-recording-when">{when}</span>
        </div>
        <p className="faces-recording-meta">
          <span>
            {startTime} – {endTime}
          </span>
          <span aria-hidden="true">·</span>
          <span>{recordingDuration(recording)}</span>
          <span aria-hidden="true">·</span>
          <span>Face match {formatScore(recording.score)}</span>
          {recording.label && (
            <>
              <span aria-hidden="true">·</span>
              <Tag className="faces-recording-label">{recording.label}</Tag>
            </>
          )}
        </p>
        <div className="faces-recording-actions">
          <Button
            size="small"
            type="primary"
            icon={<PlayCircleOutlined aria-hidden="true" />}
            onClick={onPlay}
            disabled={!canPlay}
            title={canPlay ? undefined : "No clip is available for this recording yet"}
          >
            Play clip
          </Button>
          {recording.clip_url ? (
            <a className="faces-action-link" href={recording.clip_url} download>
              <DownloadOutlined aria-hidden="true" /> Download clip
            </a>
          ) : null}
          {snapshotHref ? (
            <a className="faces-action-link" href={snapshotHref} target="_blank" rel="noreferrer">
              <CameraOutlined aria-hidden="true" /> Snapshot
            </a>
          ) : null}
          <a className="faces-action-link" href={facePlaybackLink(recording, ui)}>
            <PlayCircleOutlined aria-hidden="true" /> Open in Playback
          </a>
          <Link className="faces-action-link" to={faceEventsLink(recording.event_id)}>
            <ThunderboltOutlined aria-hidden="true" /> Open event
          </Link>
        </div>
      </div>
    </article>
  );
}

export default function FaceSearch({
  personId,
  ui,
  onBack,
}: {
  personId: string;
  ui: UiConfig;
  onBack: () => void;
}) {
  const query = useFaceDetail(personId);
  const [playing, setPlaying] = useState<FaceRecording>();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setPlaying(undefined);
  }, [personId]);

  const detail = query.data;
  const person = detail?.person;
  const name = person ? faceDisplayName(person) : "";
  const unknown = person ? faceIsUnknown(person) : false;
  const live = detail?.live ?? [];
  const recordings = detail ? sortRecordingsNewestFirst(detail.recordings) : [];
  const playingPretty = playing ? cameraName(playing.camera) : "";

  return (
    <div className="faces-search" aria-busy={query.loading}>
      <div className="faces-search-nav">
        <Button type="text" icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={onBack}>
          Back to library
        </Button>
      </div>

      {query.loading && (
        <Card className="faces-detail-loading" role="status" aria-live="polite">
          <Skeleton active avatar paragraph={{ rows: 4 }} />
          <span className="sr-only">Loading person…</span>
        </Card>
      )}

      {query.error && !detail && (
        <Alert
          className="faces-detail-error"
          type="error"
          showIcon
          title="This person could not be read"
          description={
            <Space wrap size={8} align="center">
              <span>{query.error}</span>
              <Button size="small" onClick={query.reload} loading={query.reloading}>
                Try again
              </Button>
            </Space>
          }
        />
      )}

      {detail && person && (
        <>
          <header className="faces-person-hero">
            <div className="faces-person-top">
              <FaceThumb person={person} className="faces-person-thumb" />
              <div className="faces-person-copy">
                <span className="faces-kicker">
                  <IdcardOutlined aria-hidden="true" /> Face search
                </span>
                <div className="faces-person-head">
                  <h1 className="faces-title">{name}</h1>
                  <span className={`faces-badge ${unknown ? "is-unknown" : "is-known"}`}>
                    {unknown ? "Unknown" : "Known"}
                  </span>
                </div>
                <dl className="faces-person-stats">
                  <div>
                    <dt>Faces</dt>
                    <dd>{person.face_count}</dd>
                  </div>
                  <div>
                    <dt>Events</dt>
                    <dd>{person.event_count}</dd>
                  </div>
                  <div>
                    <dt>First seen</dt>
                    <dd>{faceDateText(person.first_seen, ui)}</dd>
                  </div>
                  <div>
                    <dt>Last seen</dt>
                    <dd>{faceWhenText(person.last_seen, ui)}</dd>
                  </div>
                </dl>
                <div className="faces-cams" aria-label={`Cameras for ${name}`}>
                  {person.cameras.length > 0 ? (
                    person.cameras.map((camera) => (
                      <span key={camera} className="faces-cam-chip">
                        <VideoCameraOutlined aria-hidden="true" /> {cameraName(camera)}
                      </span>
                    ))
                  ) : (
                    <span className="faces-card-nocam">No cameras yet</span>
                  )}
                </div>
              </div>
            </div>
          </header>

          <section className="faces-section faces-live-section" aria-labelledby="faces-live-title">
            <div className="faces-section-head">
              <h2 id="faces-live-title" className="faces-section-title">
                <span className="faces-section-icon" aria-hidden="true">
                  <VideoCameraOutlined />
                </span>
                Live streams
              </h2>
              <span className="faces-section-chip">
                {live.length > 0
                  ? `${live.length} ${live.length === 1 ? "camera" : "cameras"} live now`
                  : "Not live"}
              </span>
            </div>
            {live.length === 0 ? (
              <div className="faces-live-empty">
                <span className="faces-live-empty-icon" aria-hidden="true">
                  <VideoCameraOutlined />
                </span>
                <div>
                  <p className="faces-live-empty-title">Not currently seen on any camera</p>
                  <p className="faces-live-empty-text">
                    A camera shows this person live while a face is matched within the count window.
                  </p>
                </div>
              </div>
            ) : (
              <ul className="faces-live-grid" aria-label="Live streams of this person">
                {live.map((item, index) => (
                  <li key={`${item.camera}-${item.event_id || index}`}>
                    <LiveTile item={item} ui={ui} nowMs={nowMs} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="faces-section faces-recordings-section" aria-labelledby="faces-recordings-title">
            <div className="faces-section-head">
              <h2 id="faces-recordings-title" className="faces-section-title">
                <span className="faces-section-icon" aria-hidden="true">
                  <PlayCircleOutlined />
                </span>
                Recordings
              </h2>
              <span className="faces-section-chip">
                {recordings.length} {recordings.length === 1 ? "recording" : "recordings"}
              </span>
            </div>
            {recordings.length === 0 ? (
              <div className="faces-live-empty">
                <span className="faces-live-empty-icon" aria-hidden="true">
                  <PlayCircleOutlined />
                </span>
                <div>
                  <p className="faces-live-empty-title">No recordings of this person yet</p>
                  <p className="faces-live-empty-text">
                    Recordings appear here when events include a matching face.
                  </p>
                </div>
              </div>
            ) : (
              <ol className="faces-recording-list" aria-label="Face recordings">
                {recordings.map((recording, index) => (
                  <li key={`${recording.event_id}-${recording.camera}-${index}`}>
                    <RecordingCard recording={recording} ui={ui} onPlay={() => setPlaying(recording)} />
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      {playing && (
        <Modal
          open={!!playing}
          title={`Clip · ${playingPretty}`}
          onCancel={() => setPlaying(undefined)}
          footer={null}
          width={760}
          className="faces-clip-modal"
        >
          <FaceClipPlayer key={`${playing.event_id}-${playing.camera}-${playing.start_time}`} recording={playing} ui={ui} />
        </Modal>
      )}
    </div>
  );
}
