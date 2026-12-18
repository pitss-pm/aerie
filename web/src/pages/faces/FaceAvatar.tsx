// FaceThumb shows a person's face thumbnail from the node with an honest
// person-icon fallback when there is no picture or it fails to load.
import { useEffect, useState } from "react";
import { UserOutlined } from "@ant-design/icons";
import { faceDisplayName, faceThumbUrl } from "./model";

export default function FaceThumb({
  person,
  className,
}: {
  person: { id: string; name?: string; thumbnail_url?: string };
  className?: string;
}) {
  const src = faceThumbUrl(person);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const classes = `faces-thumb${className ? ` ${className}` : ""}`;
  if (!src || failed) {
    return (
      <span className={`${classes} faces-thumb-fallback`} aria-hidden="true">
        <UserOutlined />
      </span>
    );
  }
  return (
    <img
      className={classes}
      src={src}
      alt={`${faceDisplayName(person)} face`}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
