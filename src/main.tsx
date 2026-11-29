import { createRoot } from "react-dom/client";
import App from "./App";
import { CloudProvider } from "./cloud/Cloud";
import "./styles.css";
import "./cockpit.css";
createRoot(document.getElementById("root")!).render(
  <CloudProvider>
    <App />
  </CloudProvider>,
);
