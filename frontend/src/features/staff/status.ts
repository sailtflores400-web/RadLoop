import type {Row} from "../../api/contracts"
export function status(t: Row) {
  return !t.source_ok
    ? "台账不可用，需补资料"
    : t.state === "pending"
      ? "下一轮待审"
      : !t.task
        ? "待核实登记"
        : t.recipient
          ? "转交待接收"
          : t.owner
            ? "已签收"
            : t.nominee
              ? "待签收"
              : "待分派";
}
