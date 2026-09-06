import { useEffect } from "react";
import { Button, Result } from "antd";
import { Link } from "react-router-dom";

// NotFound is the styled fallback for an unknown hash route. It keeps the
// shell (rail, header, status bar) and offers a way back to Live.
export default function NotFound() {
  useEffect(() => {
    const previous = document.title;
    document.title = "Page not found - Aerie";
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <Result
      status="404"
      title={
        <h2 className="notfound-title" style={{ margin: 0 }}>
          Nothing here.
        </h2>
      }
      subTitle="This page does not exist."
      extra={
        <Link to="/">
          <Button type="primary">Go to Live</Button>
        </Link>
      }
    />
  );
}
