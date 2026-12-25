import { useState } from "react";
import { CONTROL_SPACING_MAX, CONTROL_SPACING_STEP, type CameraPreset, type MatchCameraMode, type ControlLayout, type ControlSize } from "./settings/game-prefs";

export { CONTROL_SPACING_MAX, CONTROL_SPACING_STEP, type CameraPreset, type ControlLayout, type ControlSize } from "./settings/game-prefs";

type Props = {
  controlLayout: ControlLayout;
  cameraPreset: CameraPreset;
  matchCamera?: { mode: MatchCameraMode; onChange: (value: MatchCameraMode) => void };
  controlSize: ControlSize;
  controlSpacing: number;
  exitConfirmOpen: boolean;
  onControlLayoutChange: (value: ControlLayout) => void;
  onCameraPresetChange: (value: CameraPreset) => void;
  onControlSizeChange: (value: ControlSize) => void;
  onControlSpacingChange: (value: number) => void;
  musicVolume?: { value: number; onChange: (value: number) => void };
  onRestoreGameplayPrefs?: () => boolean;
  onRequestExit: () => void;
  onCancelExit: () => void;
  onConfirmExit: () => void;
  onClose: () => void;
};

const layoutOptions: Array<{ value: ControlLayout; label: string }> = [
  { value: "space-left", label: "SPACE ←  D-PAD →" },
  { value: "dpad-left", label: "D-PAD ←  SPACE →" },
];

const cameraOptions: Array<{ value: CameraPreset; label: string }> = [
  { value: "center", label: "Center" },
  { value: "wide", label: "Wide" },
  { value: "close", label: "Close" },
];

const sizeOptions: Array<{ value: ControlSize; label: string }> = [
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
];

export default function PortraitGameMenu({
  controlLayout,
  cameraPreset,
  matchCamera,
  controlSize,
  controlSpacing,
  exitConfirmOpen,
  onControlLayoutChange,
  onCameraPresetChange,
  onControlSizeChange,
  onControlSpacingChange,
  musicVolume,
  onRestoreGameplayPrefs,
  onRequestExit,
  onCancelExit,
  onConfirmExit,
  onClose,
}: Props) {
  const [resetNotice, setResetNotice] = useState("");
  return (
    <div className="portrait-menu-backdrop" role="presentation" onPointerDown={onClose}>
      <section
        className={onRestoreGameplayPrefs ? "portrait-game-menu portrait-game-menu--game-prefs" : "portrait-game-menu"}
        role="dialog"
        aria-modal="true"
        aria-labelledby="portrait-menu-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header>
          <div><span>UTILITY</span><h2 id="portrait-menu-title">MENU</h2></div>
          <button className="portrait-menu-x" type="button" onClick={onClose} aria-label="Đóng menu">×</button>
        </header>

        <div className="portrait-game-menu-content">
        {exitConfirmOpen ? (
          <div className="portrait-exit-confirm">
            <strong>Rời màn chơi?</strong>
            <p>Nhạc và lượt chơi hiện tại sẽ kết thúc.</p>
            <div>
              <button type="button" onClick={onCancelExit}>HỦY</button>
              <button className="danger" type="button" onClick={onConfirmExit}>RỜI</button>
            </div>
          </div>
        ) : (
          <>
            <div className="portrait-settings-title">CÀI ĐẶT</div>
            {musicVolume && <SettingRow label="Âm lượng nhạc">
              <div className="portrait-range-setting">
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={musicVolume.value}
                  aria-label="Âm lượng nhạc"
                  aria-valuetext={`${musicVolume.value}%`}
                  onChange={(event) => musicVolume.onChange(event.currentTarget.valueAsNumber)}
                />
                <span aria-hidden="true">{musicVolume.value}%</span>
              </div>
            </SettingRow>}
            <SettingRow label="Control Layout">
              <div className="portrait-segments portrait-layout-segments">
                {layoutOptions.map((option) => (
                  <button key={option.value} type="button" className={controlLayout === option.value ? "selected" : ""} aria-pressed={controlLayout === option.value} onClick={() => onControlLayoutChange(option.value)}>{option.label}</button>
                ))}
              </div>
            </SettingRow>
            {matchCamera && <SettingRow label="Camera Mode">
              <div className="portrait-segments">
                {(["auto","fixed"] as const).map(mode => (
                  <button key={mode} type="button" className={matchCamera.mode === mode ? "selected" : ""} aria-pressed={matchCamera.mode === mode} onClick={() => matchCamera.onChange(mode)}>{mode === "auto" ? "Auto" : "Fixed"}</button>
                ))}
              </div>
            </SettingRow>}
            <SettingRow label="Camera">
              <div className="portrait-segments three">
                {cameraOptions.map((option) => (
                  <button key={option.value} type="button" className={cameraPreset === option.value ? "selected" : ""} aria-pressed={cameraPreset === option.value} onClick={() => onCameraPresetChange(option.value)}>{option.label}</button>
                ))}
              </div>
            </SettingRow>
            <SettingRow label="Control Size">
              <div className="portrait-segments">
                {sizeOptions.map((option) => (
                  <button key={option.value} type="button" className={controlSize === option.value ? "selected" : ""} aria-pressed={controlSize === option.value} onClick={() => onControlSizeChange(option.value)}>{option.label}</button>
                ))}
              </div>
            </SettingRow>
            <SettingRow label="Control Spacing">
              <div className="portrait-range-setting">
                <input
                  type="range"
                  min={0}
                  max={CONTROL_SPACING_MAX}
                  step={CONTROL_SPACING_STEP}
                  value={controlSpacing}
                  aria-label="Control Spacing"
                  aria-valuetext={controlSpacing === 0 ? "Default" : `+${controlSpacing}px`}
                  onChange={(event) => onControlSpacingChange(Number(event.currentTarget.value))}
                />
                <span>{controlSpacing === 0 ? "Default" : `+${controlSpacing}px`}</span>
              </div>
            </SettingRow>
            {onRestoreGameplayPrefs && <>
            <button className="portrait-menu-action close" type="button" onClick={() => {
              const persisted = onRestoreGameplayPrefs();
              setResetNotice(persisted ? "Đã khôi phục cài đặt khi chơi." : "Đã đặt lại cho lượt này. Chưa xác nhận lưu trên thiết bị.");
            }}>KHÔI PHỤC CÀI ĐẶT KHI CHƠI</button>
            <span className="portrait-prefs-notice" role="status">{resetNotice}</span>
            </>}
            <button className="portrait-menu-action danger" type="button" onClick={onRequestExit}>RỜI MÀN CHƠI</button>
            <button className="portrait-menu-action close" type="button" onClick={onClose}>ĐÓNG MENU</button>
          </>
        )}
        </div>
      </section>
    </div>
  );
}

function SettingRow({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="portrait-setting-row"><strong>{label}</strong>{children}</div>;
}
