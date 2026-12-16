// UI tab: client-side preferences kept in this browser only. The option set,
// defaults, labels and help copy follow the standard settings layout.

import { useState } from "react";
import { Alert, Button, Card, Divider, Select, Switch, Typography } from "antd";
import { playbackRates } from "../../lib/playback";
import {
  clearStoredLayouts,
  clearStreamingSettings,
  readAlertVideos,
  readAutoLiveView,
  readDefaultPlaybackRate,
  readWeekStartsOn,
  UI_WEEKDAYS,
  writeAlertVideos,
  writeAutoLiveView,
  writeDefaultPlaybackRate,
  writeWeekStartsOn,
  type WeekStart,
} from "../../lib/uiPreferences";
import { FeedbackAlert, SettingRow } from "./ui";
import type { Feedback } from "./types";

export default function UiTab() {
  const [autoLive, setAutoLiveState] = useState(readAutoLiveView);
  const [alertVideos, setAlertVideosState] = useState(readAlertVideos);
  const [playbackRate, setPlaybackRateState] = useState(readDefaultPlaybackRate);
  const [weekStartsOn, setWeekStartsOnState] = useState<WeekStart>(readWeekStartsOn);
  const [feedback, setFeedback] = useState<Feedback>();
  // Offer only the rates this browser can play; a saved rate Safari cannot
  // play is shown as the clamped effective rate.
  const rates = playbackRates();
  const effectivePlaybackRate = rates.includes(playbackRate)
    ? playbackRate
    : playbackRate > 2 && rates.includes(2)
      ? 2
      : 1;

  const setAutoLive = (value: boolean) => {
    setAutoLiveState(value);
    writeAutoLiveView(value);
  };
  const setAlertVideos = (value: boolean) => {
    setAlertVideosState(value);
    writeAlertVideos(value);
  };
  const setPlaybackRate = (value: number) => {
    setPlaybackRateState(value);
    writeDefaultPlaybackRate(value);
  };
  const setWeekStartsOn = (value: WeekStart) => {
    setWeekStartsOnState(value);
    writeWeekStartsOn(value);
  };

  const clearLayouts = async () => {
    const count = await clearStoredLayouts();
    setFeedback(
      count
        ? { kind: "ok", text: `Cleared stored layouts (${count}).` }
        : { kind: "info", text: "No stored layouts found." },
    );
  };

  const clearStreaming = async () => {
    const count = await clearStreamingSettings();
    setFeedback(
      count
        ? { kind: "ok", text: "Cleared streaming settings for all camera groups." }
        : { kind: "info", text: "No streaming settings found." },
    );
  };

  return (
    <Card className="settings-section-card" title="General Settings">
      <Alert
        type="info"
        showIcon
        title="Stored in this browser"
        description="These preferences stay in this browser and are never sent to the server. Default Playback Rate is used by Playback; the Live and Review views do not apply the other preferences yet."
        style={{ marginBottom: 16 }}
      />

      <div className="settings-subsection">
        <Typography.Title level={5} className="settings-subsection-title">
          Live Dashboard
        </Typography.Title>
        <div className="setting-row">
          <div className="setting-copy">
            <div className="setting-title">
              <label htmlFor="ui-auto-live" className="setting-label">
                Automatic Live View
              </label>
            </div>
            <span className="setting-help">
              Automatically switch to a camera's live view when activity is detected. Disabling this option causes static camera
              images on the Live dashboard to only update once per minute.
            </span>
          </div>
          <div className="setting-control">
            <Switch id="ui-auto-live" aria-label="Automatic Live View" checked={autoLive} onChange={setAutoLive} />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <div className="setting-title">
              <label htmlFor="ui-alert-videos" className="setting-label">
                Play Alert Videos
              </label>
            </div>
            <span className="setting-help">
              By default, recent alerts on the Live dashboard play as small looping videos. Disable this option to only show a
              static image of recent alerts on this device/browser.
            </span>
          </div>
          <div className="setting-control">
            <Switch id="ui-alert-videos" aria-label="Play Alert Videos" checked={alertVideos} onChange={setAlertVideos} />
          </div>
        </div>
      </div>

      <div className="settings-subsection">
        <Typography.Title level={5} className="settings-subsection-title">
          Stored Layouts
        </Typography.Title>
        <p className="settings-section-intro">
          The layout of cameras in a camera group can be dragged/resized. The positions are stored in your browser's local storage.
        </p>
        <div className="settings-actions">
          <Button aria-label="Clear All Layouts" onClick={() => void clearLayouts()}>
            Clear All Layouts
          </Button>
        </div>
      </div>

      <div className="settings-subsection">
        <Typography.Title level={5} className="settings-subsection-title">
          Camera Group Streaming Settings
        </Typography.Title>
        <p className="settings-section-intro">
          Streaming settings for each camera group are stored in your browser's local storage.
        </p>
        <div className="settings-actions">
          <Button aria-label="Clear All Streaming Settings" onClick={() => void clearStreaming()}>
            Clear All Streaming Settings
          </Button>
        </div>
      </div>

      <Divider />

      <div className="settings-subsection">
        <Typography.Title level={5} className="settings-subsection-title">
          Recordings Viewer
        </Typography.Title>
        <SettingRow
          id="ui-playback-rate"
          label="Default Playback Rate"
          help="Default playback rate for recordings playback."
        >
          <Select
            id="ui-playback-rate"
            aria-label="Default Playback Rate"
            value={String(effectivePlaybackRate)}
            onChange={(v) => setPlaybackRate(Number(v))}
            options={rates.map((rate) => ({ value: String(rate), label: `${rate}x` }))}
            style={{ width: 110 }}
          />
        </SettingRow>
      </div>

      <Divider />

      <div className="settings-subsection">
        <Typography.Title level={5} className="settings-subsection-title">
          Calendar
        </Typography.Title>
        <SettingRow
          id="ui-week-start"
          label="First Weekday"
          help="The day that the weeks of the review calendar begin on."
        >
          <Select
            id="ui-week-start"
            aria-label="First Weekday"
            value={String(weekStartsOn)}
            onChange={(v) => setWeekStartsOn(Number(v) === 1 ? 1 : 0)}
            options={UI_WEEKDAYS.map((day, index) => ({ value: String(index), label: day }))}
            style={{ width: 130 }}
          />
        </SettingRow>
      </div>

      <FeedbackAlert feedback={feedback} />
    </Card>
  );
}
