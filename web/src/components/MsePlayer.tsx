import { useMsePlayer } from "../hooks/useMsePlayer";

// MsePlayer shows a camera's live stream in a video element.
export default function MsePlayer({ camera }: { camera: string }) {
  const video = useMsePlayer(camera);
  return <video ref={video} muted autoPlay playsInline style={{ width: "100%", aspectRatio: "16/9", background: "#000", display: "block" }} />;
}
