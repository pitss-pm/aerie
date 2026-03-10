import React from "react";
import ReactDOM from "react-dom/client";
import { ConfigProvider, theme as antd } from "antd";
import { HashRouter } from "react-router-dom";
import App from "./App";
import "antd/dist/reset.css";

// The same choice the other Aerie pages make, from the static UI's key too.
const stored = localStorage.getItem("aerie-ui-theme") || localStorage.getItem("aerie-ui-theme");
const dark = stored ? stored === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConfigProvider theme={{ algorithm: dark ? antd.darkAlgorithm : antd.defaultAlgorithm, token: { colorPrimary: "#0aac8b" } }}>
      <HashRouter>
        <App />
      </HashRouter>
    </ConfigProvider>
  </React.StrictMode>,
);
