import { ConfigProvider } from "@arco-design/web-react";
import enUS from "@arco-design/web-react/es/locale/en-US";
import zhCN from "@arco-design/web-react/es/locale/zh-CN";
import { SessionProvider } from "./app/session";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import "./tokens.css";
import { RootErrorBoundary } from "./app/ErrorBoundary";
import { AppRoutes } from "./app/routes";
import { AppSettingsProvider, useAppSettings } from "./app/settings";
import "@arco-design/web-react/dist/css/arco.css";
import "@arco-themes/react-arco-pro/theme.css";

import "@arco-design/web-react/es/_util/react-19-adapter";
import "./index.css";
import "./official-pages.css";
import "./access.css";
import "./patient.css";
import "./radloop.css";

function ConfiguredApplication() {
  const { locale } = useAppSettings();

  return (
    <ConfigProvider
      locale={locale === "zh-CN" ? zhCN : enUS}
      componentConfig={{
        Button: { size: "default" },
        Card: { bordered: false },
        Table: { border: false },
      }}
    >
      <HashRouter>
        <SessionProvider>
          <AppRoutes />
        </SessionProvider>
      </HashRouter>
    </ConfigProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <RootErrorBoundary>
    <StrictMode>
      <AppSettingsProvider>
        <ConfiguredApplication />
      </AppSettingsProvider>
    </StrictMode>
  </RootErrorBoundary>,
);
