import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";
import Login from "./pages/login/Login";
import { ThemeProvider } from "./theme";
import "antd/dist/reset.css";
import "./accents.css";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider>
      {window.location.pathname === "/login" ? (
        <Login />
      ) : (
        <HashRouter>
          <App />
        </HashRouter>
      )}
    </ThemeProvider>
  </React.StrictMode>,
);
