import { Button, Modal } from "@arco-design/web-react"
export function ConfirmDialog({
  label,
  question,
  onConfirm,
  disabled,
}: {
  label: string;
  question: string;
  onConfirm: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      disabled={disabled}
      onClick={() =>
        Modal.confirm({
          title: label,
          content: question,
          okText: "确认",
          cancelText: "取消",
          onOk: onConfirm,
        })
      }
    >
      {label}
    </Button>
  );
}
