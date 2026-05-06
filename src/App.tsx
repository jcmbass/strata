import { CanvasProvider } from "./context/CanvasContext";
import { DrawboardCanvas } from "./components/canvas/DrawboardCanvas";
import { FloatingToolbar } from "./components/toolbar/FloatingToolbar";
import { ActivityLog } from "./components/activity/ActivityLog";

export default function App() {
  return (
    <CanvasProvider>
      <div className="relative h-full w-full overflow-hidden bg-canvas">
        <DrawboardCanvas />
        <ActivityLog />
        <FloatingToolbar />
      </div>
    </CanvasProvider>
  );
}
