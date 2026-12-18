// Shapes the Faces page reads from the node API: the face library list, one
// person's detail with live cameras and recordings, and the face event shape
// events may carry in their optional `faces` array.

export type PersonSummary = {
  id: string;
  name: string;
  known: boolean;
  face_count: number;
  event_count: number;
  first_seen: number;
  last_seen: number;
  cameras: string[];
  thumbnail_url?: string;
};

export type FaceLive = {
  camera: string;
  last_seen: number;
  event_id: string;
  thumbnail_url?: string;
};

export type FaceRecording = {
  event_id: string;
  camera: string;
  start_time: number;
  end_time?: number | null;
  score: number;
  label: string;
  thumbnail_url?: string;
  snapshot_url?: string;
  clip_url?: string;
  vod_url?: string;
};

export type FaceDetail = {
  person: PersonSummary;
  live: FaceLive[];
  recordings: FaceRecording[];
};

export type EventFace = {
  person_id: string;
  name: string;
  known: boolean;
  score: number;
};
