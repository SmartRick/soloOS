import { useState } from "react";
import { CircleNotchIcon, FileIcon, FolderOpenIcon } from "@phosphor-icons/react";
import { api } from "../api";
import { Button } from "./ui";

export interface PathPickerInputProps {
  value: string;
  onChange: (value: string) => void;
  mode?: "directory" | "file";
  title?: string;
  placeholder?: string;
  disabled?: boolean;
  demo?: boolean;
  buttonLabel?: string;
  className?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
  ariaLabel?: string;
}

/**
 * 支持「手动输入路径 + 点击唤起本机系统文件/文件夹选择框」的组合输入控件。
 */
export function PathPickerInput({
  value,
  onChange,
  mode = "directory",
  title,
  placeholder,
  disabled = false,
  demo = false,
  buttonLabel,
  className = "ops-form-input",
  filters,
  ariaLabel,
}: PathPickerInputProps) {
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState("");

  const pick = async () => {
    if (disabled || demo || picking) return;
    setPicking(true);
    setPickError("");
    try {
      const result = await api.pickSystemPath({
        mode,
        title: title || (mode === "directory" ? "选择本地文件夹" : "选择本地文件"),
        initialPath: value.trim() || undefined,
        filters,
      });
      if (!result.cancelled && result.path) {
        onChange(result.path);
      }
    } catch (reason) {
      setPickError(
        reason instanceof Error ? reason.message : "无法打开系统选择窗口，请手动填写路径",
      );
    } finally {
      setPicking(false);
    }
  };

  const label = buttonLabel || (mode === "directory" ? "选择目录" : "选择文件");

  return (
    <div className="ops-path-picker">
      <div className="ops-path-picker-row">
        <input
          className={className}
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            if (pickError) setPickError("");
            onChange(event.target.value);
          }}
        />
        <Button
          type="button"
          size="sm"
          className="ops-path-picker-btn"
          disabled={disabled || demo || picking}
          title={
            demo
              ? "演示模式下暂不可唤起本机目录窗口，可直接手动输入"
              : `打开系统窗口${label}`
          }
          onClick={() => void pick()}
        >
          {picking ? (
            <CircleNotchIcon size={14} className="is-spinning" />
          ) : mode === "directory" ? (
            <FolderOpenIcon size={14} />
          ) : (
            <FileIcon size={14} />
          )}
          <span>{picking ? "等待选择…" : label}</span>
        </Button>
      </div>
      {pickError ? (
        <div className="ops-path-picker-err" role="alert">
          {pickError}
        </div>
      ) : null}
    </div>
  );
}
