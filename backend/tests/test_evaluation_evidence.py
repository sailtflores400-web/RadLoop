"""Real review endpoints and Worker, with deliberately wrong synthetic candidates."""

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db import engine
from backend.models.clinical import Decision, Publication
from backend.models.execution import Responsibility
from backend.models.identity import Audit
from backend.services.assessment import supported
from backend.services.reconciliation import Chart

from .test_independent_recommendations import context, fact
from .test_inference import findings
from .test_manual import completion, deliver, submit, verify
from .test_plans import setup, version

PENDING_REPORT = "右肺上叶结节：已完成胸部 CT，报告待领取。"
PENDING_NOTICE = "右肺上叶结节复查已预约，等待医院通知。"


@pytest.mark.parametrize(
    "text,positive",
    [
        ("右肺上叶结节本次未评价。", False),
        ("右肺上叶结节.", False),
        ("复查目的: 右肺上叶结节. 左肺下叶结节已对照。", False),
        ("上次右肺上叶结节较前稳定. 左肺下叶结节本次缩小。", False),
        ("右肺上叶结节本次未评价! 左肺下叶结节已对照。", False),
        ("右肺上叶结节较前稳定. 本次撤回比较结论。", False),
        ("右肺上叶结节 5.2 mm. 左肺下叶结节本次未评价。", True),
        ("右肺上叶结节与2026.01.10对照稳定. 左肺下叶结节与4月片对照。", True),
        ("右肺上叶结节较前片大小稳定。", True),
        ("右肺上叶结节此次没有纳入本次对照范围。", False),
        ("右肺上叶结节本次暂不作评价。", False),
        ("右肺上叶结节未作本次比较。", False),
        ("右肺上叶结节与前片对照，未见明显变化。", True),
        ("右肺上叶结节与前片相比未见增大。", True),
        ("左肺下叶结节尚未评价，右肺上叶结节与前片对照稳定。", True),
        ("右肺上叶结节本次不予对照，左肺下叶结节稳定。", False),
        ("右肺上叶结节上次未评价，本次与前片对照大小稳定。", True),
        ("上次右肺上叶结节较前片稳定。", False),
        ("右肺上叶结节拟在下次进行比较。", False),
        ("右肺上叶结节的评价本次未进行。", False),
        ("右肺上叶结节检查已登记。", False),
        ("此次未将右肺上叶结节列入比较范围。", False),
        ("本次未对右肺上叶结节进行对照。", False),
        ("此次右肺上叶结节未能作出评价。", False),
        ("病史记载右肺上叶结节大小稳定。", False),
        ("仅转录一月结论“右肺上叶结节大小稳定”。", False),
        ("请患者于下月复查胸部 CT，对照右肺上叶结节。", False),
        ("撤销右肺上叶结节于2027年3月复查胸部 CT 的建议。", False),
        ("右肺上叶结节稳定，左肺下叶结节缩小，但右肺上叶结节本次未作评价。", False),
        ("右肺上叶结节原记录稳定，建议复查，然而本次未作评价。", False),
        ("本次未对左肺下叶结节作出评价，右肺上叶结节与前片对照无明显改变。", True),
        ("右肺上叶结节对照片中未见新增异常。", True),
        ("既往未对右肺上叶结节行比较，本轮对照原片未见明显变化。", True),
        ("右肺上叶结节与既往影像比较未见进展。", True),
        ("本次检查范围未覆盖右肺上叶结节。", False),
        ("本次评估范围不包括右肺上叶结节。", False),
        ("本次评估未包括右肺上叶结节。", False),
        ("右肺上叶结节没有作出明确评价。", False),
        ("右肺上叶结节未能与上次进行比较。", False),
        ("右肺上叶结节待取得前片后再行评估。", False),
        ("复查目的为右肺上叶结节，左肺下叶结节较前缩小。", False),
        ("复查目的：右肺上叶结节;左肺下叶结节较前缩小。", False),
        ("右肺上叶结节较前稳定;左肺下叶结节本次未评价。", True),
        ("右肺上叶结节较前稳定;左肺下叶结节与4月片比较稳定。", True),
        ("右肺上叶结节较前稳定;本次撤回比较结论。", False),
        ("右肺上叶结节为前次报告结论。", False),
        ("右肺上叶结节未见明确对照依据。", False),
        ("右肺上叶结节拟复查。", False),
        ("右肺上叶结节及左肺下叶结节均未进行对照。", False),
        ("右肺上叶结节已对照，未见异常。", True),
        ("右肺上叶结节较前缩小，待复查时继续对照。", True),
        ("右肺上叶结节经对照，大小没有明显改变。", True),
        ("复查对象：右肺上叶结节（见前次报告）。", False),
        ("就诊原因：右肺上叶结节复查。", False),
        ("右肺上叶结节本次评价待补，需调取前片。", False),
        ("复查右肺上叶结节。", False),
        ("右肺上叶结节（检查目的），左肺下叶结节与前片比较无变化。", False),
        ("复查对象：右肺上叶结节，与上次对照未见增大。", True),
        ("右肺上叶结节直径约 6 mm，边界较清。", True),
        ("右肺上叶结节缩小，建议复查。", True),
        ("本次未就右肺上叶结节单独作出评价。", False),
        ("右肺上叶结节，本次暂未进行影像对比。", False),
        ("右肺上叶结节此次未列入影像学评估范围。", False),
        ("右肺上叶结节本次未作比较。", False),
        ("右肺上叶结节同前片对照，未显示明显增大。", True),
        ("右肺上叶结节未见增大，与既往片对照大小稳定。", True),
        ("右肺上叶结节与前片比较，没有显示新的异常。", True),
        ("右肺上叶结节本次经影像复核，未见明显大小变化。", True),
        ("右肺上叶结节本次未显示，需补充资料。", False),
        ("右肺上叶结节未显示于本次检查图像中。", False),
        ("右肺上叶结节未在本次扫描范围内。", False),
        ("右肺上叶结节不在此次检查范围内。", False),
        ("右肺上叶结节本次扫描未覆盖。", False),
        ("右肺上叶结节本次未见明确评价。", False),
        ("右肺上叶结节此次未被评价。", False),
        ("右肺上叶结节未作出任何评价。", False),
        ("右肺上叶结节未能明确是否有变化。", False),
        ("本次拟对照右肺上叶结节。", False),
        ("右肺上叶结节仅列为复查对象。", False),
        ("针对右肺上叶结节，需进一步评估。", False),
        ("右肺上叶结节与前片比较，未见明确增大。", True),
        ("右肺上叶结节此次扫描范围内可见，较前缩小。", True),
        ("左肺下叶结节不在扫描范围内，右肺上叶结节本次对照稳定。", True),
        ("右肺上叶结节较前变小，拟对照下次影像。", True),
        ("右肺上叶结节，3个月后复查胸部 CT。", False),
        ("右肺上叶结节，2027年3月复查低剂量胸部 CT。", False),
        ("2周后复查胸部 CT，对照右肺上叶结节。", False),
        ("右肺上叶结节：计划三个月后再查。", False),
        ("右肺上叶结节此次未能显示。", False),
        ("未能显示右肺上叶结节。", False),
        ("右肺上叶结节本次未见评价，需补充。", False),
        ("右肺上叶结节未能判断有无变化。", False),
        ("右肺上叶结节仅作为病史提及。", False),
        ("此次复查原因为右肺上叶结节。", False),
        ("右肺上叶结节稳定，3个月后复查。", True),
        ("右肺上叶结节与3个月前复查片相比无明显变化。", True),
        ("右肺上叶结节本次未能显示明显增大。", True),
        ("右肺上叶结节本次未予描述。", False),
        ("右肺上叶结节本次未作专门评价。", False),
        ("右肺上叶结节在本次检查中未被提及。", False),
        ("右肺上叶结节，复查报告未提及。", False),
        ("右肺上叶结节无相关评价。", False),
        ("右肺上叶结节未包含在本次扫描范围内。", False),
        ("右肺上叶结节目前缺乏评价依据。", False),
        ("右肺上叶结节，因缺少原片无法作出可靠评价。", False),
        ("右肺上叶结节下月复查。", False),
        ("右肺上叶结节，仅预约下次检查。", False),
        ("右肺上叶结节本次仅作为复查指征。", False),
        ("右肺上叶结节本次仅为随访目标。", False),
        ("右肺上叶结节，图像质量差，不能作出结论。", False),
        ("本次报告未描述右肺上叶结节。", False),
        ("右肺上叶结节不属于此次检查范围。", False),
        ("右肺上叶结节本次未见相关评价。", False),
        ("仅登记右肺上叶结节复查报告。", False),
        ("右肺上叶结节，请补充检查。", False),
        ("右肺上叶结节不建议复查。", False),
        ("右肺上叶结节暂不建议进一步检查。", False),
        ("右肺上叶结节暂无复查建议。", False),
        ("右肺上叶结节，若持续出血，3个月后复查。", False),
        ("右肺上叶结节3至6个月后行胸部 CT 复查。", False),
        ("右肺上叶结节不再安排复查。", False),
        ("患者上传了右肺上叶结节的复查报告。", False),
        ("右肺上叶结节仅为临床诊断，未纳入本次扫查范围。", False),
        ("右肺上叶结节没有出现在本次扫描范围。", False),
        ("原记录中右肺上叶结节稳定，现要求复查。", False),
        ("右肺上叶结节本次未明确是否增大。", False),
        ("右肺上叶结节大小稳定，未描述其余异常。", True),
        ("右肺上叶结节与前片比较，未见相关增大征象。", True),
        ("既往右肺上叶结节未作对照，本次右肺上叶结节直径5毫米。", True),
        ("右肺上叶结节大小未变，左肺下叶结节未被提及。", True),
        ("右肺上叶结节稳定，暂无新的随访建议。", True),
        ("右肺上叶结节稳定，不建议下月复查。", True),
        ("右肺上叶结节较前增大，如有不适请复诊。", True),
        ("右肺上叶结节本次对比无变化，建议半年复查。", True),
        ("右肺上叶结节本次与前次比较，未见明显变化。", True),
        ("右肺上叶结节本次未见显示，考虑已吸收。", True),
        ("上述右肺上叶结节，复查仅提及左肺下叶结节。", False),
        ("临床提示右肺上叶结节，左肺下叶结节较前稳定。", False),
        ("右肺上叶结节本次无影像资料。", False),
        ("右肺上叶结节未被本次报告评价。", False),
        ("右肺上叶结节：本次复查只评价了左肺下叶结节。", False),
        ("右肺上叶结节未能扫及。", False),
        ("右肺上叶结节的对照尚未完成。", False),
        ("右肺上叶结节无法评判大小变化。", False),
        ("右肺上叶结节和左肺下叶结节，仅后者已评估。", False),
        ("右肺上叶结节与左肺下叶结节中仅评价左肺下叶结节。", False),
        ("右肺上叶结节拟结合既往片评估。", False),
        ("右肺上叶结节需待原片到位后再评价。", False),
        ("右肺上叶结节原先建议复查。", False),
        ("右肺上叶结节未见对照描述。", False),
        ("右肺上叶结节本轮复查待完成。", False),
        ("右肺上叶结节：未复查。", False),
        ("右肺上叶结节：请三月复查及对照。", False),
        ("右肺上叶结节已完成复查。", False),
        ("右肺上叶结节已预约复查。", False),
        ("右肺上叶结节仅完成预约。", False),
        ("右肺上叶结节已预约胸部CT。", False),
        ("右肺上叶结节已登记检查。", False),
        ("右肺上叶结节已预约复查，本次与前片对照缩小。", True),
        ("右肺上叶结节检查顺利完成。", False),
        ("右肺上叶结节已做胸部CT。", False),
        ("右肺上叶结节已完成胸部 CT 检查。", False),
        ("右肺上叶结节胸部CT复查已完成。", False),
        ("右肺上叶结节已于9月12日完成胸部CT复查。", False),
        ("右肺上叶结节已预约9月12日胸部CT检查。", False),
        ("右肺上叶结节9月12日已预约复查。", False),
        ("右肺上叶结节已预约2026-09-12 09:30胸部CT检查。", False),
        ("右肺上叶结节复查预约时间：2026-09-12 09:30。", False),
        ("右肺上叶结节已预约2026年9月12日09时30分复查胸部CT。", False),
        ("右肺上叶结节2026年9月12日上午已完成胸部CT检查。", False),
        ("右肺上叶结节已预约2026-09-12 09:30复查胸部 CT。", False),
        ("右肺上叶结节预约时间 2026-09-12 09:30。", False),
        ("右肺上叶结节预约时段：下午 13：30 至 14：30。", False),
        ("右肺上叶结节已预约，检查时间 9月12日 上午九点半。", False),
        ("右肺上叶结节已预约，2026-09-12 09:30。", False),
        ("右肺上叶结节：2026-09-12 09:30。", False),
        ("右肺上叶结节预约2026-09-12 09:30 · 虚构影像医院 · 胸部 CT。", False),
        ("右肺上叶结节预约日期 2026-09-12 09:30，检查医院：虚构演练医院。", False),
        ("右肺上叶结节预约日期 2026-09-12 09:30，检查医院：虚构院外。", False),
        ("右肺上叶结节预约日期 2026-09-12 09:30，检查医院：影迹一院东区。", False),
        ("右肺上叶结节预约日期 2026-09-12 09:30，检查医院：演练医院（东区）。", False),
        ("右肺上叶结节预约日期 2026-09-12 09:30，检查医院：院外复查点。", False),
        ("右肺上叶结节2026-09-12 09:30 · 虚构院外 · 胸部 CT。", False),
        ("右肺上叶结节2026-09-12 09:30 · 影迹一院（东区） · 低剂量胸部 CT。", False),
        (
            "右肺上叶结节原预约 2026-09-12 09:30，检查项目：胸部 CT，医院：虚构院外。",
            False,
        ),
        ("右肺上叶结节原预约 2026-09-12 09:30 检查项目 胸部 CT 医院 虚构院外。", False),
        (
            "右肺上叶结节预约日期 2026-09-12，检查项目 胸部 CT，检查医院 虚构院外。",
            False,
        ),
        (
            "右肺上叶结节预约日期：2026-09-12，预约时段：09:30，检查医院：虚构院外，本次未评价。",
            False,
        ),
        ("右肺上叶结节检查医院：虚构院外，预约日期 2026-09-12 09:30。", False),
        (
            "右肺上叶结节预约日期 2026-09-12 09:30，检查医院：虚构院外，较前未见增大。",
            True,
        ),
        (
            "右肺上叶结节原预约 2026-09-12 09:30，检查项目：胸部 CT，医院：虚构院外，直径 5.2 mm。",
            True,
        ),
        ("右肺上叶结节2026-09-12 09:30 · 虚构院外 · 胸部 CT 示直径 5.2 mm。", True),
        ("右肺上叶结节较前缩小，预约日期 2026-09-12 09:30，检查医院：虚构院外。", True),
        ("右肺上叶结节复查见 5.2 mm，检查医院：演练医院（东区）。", True),
        ("右肺上叶结节本次医院报告显示较前缩小。", True),
        ("检查医院报告显示右肺上叶结节较前缩小。", True),
        ("检查医院：院外 右肺上叶结节较前缩小。", True),
        (
            "右肺上叶结节预约日期 2026-09-12 09:30，检查医院：院外 CT 示直径5.2mm。",
            True,
        ),
        (
            "右肺上叶结节原预约 2026-09-12 09:30，检查项目：胸部高分辨率CT，医院：演练点。",
            False,
        ),
        ("右肺上叶结节2026-09-12 09:30 · 虚构院外 · 胸部高分辨率CT。", False),
        ("右肺上叶结节2026-09-12 09:30 · 虚构院外 · 胸部高分辨率CT，较前稳定。", True),
        ("右肺上叶结节2026-09-12 09:30 · 虚构院外 · 胸部高分辨率CT示直径5.2mm。", True),
        (
            "右肺上叶结节较前缩小，预约日期 2026-09-12 09:30，检查医院：院外 本次未作评价。",
            False,
        ),
        (
            "右肺上叶结节原预约 2026-09-12 09:30，检查项目：胸部高分辨率CT，医院：虚构示范点。",
            False,
        ),
        (
            "右肺上叶结节原预约 2026-09-12 09:30，检查项目：无增强胸部扫描，医院：示范区。",
            False,
        ),
        ("右肺上叶结节2026-09-12 09:30 · 虚构院外 · 胸部 CT 直径5.2mm。", True),
        ("右肺上叶结节复查记录 已预约2026-09-12 09:30。", False),
        ("右肺上叶结节预约记录 2026-09-12 09:30。", False),
        (
            "右肺上叶结节预约日期 2026-09-12 09:30，检查医院：虚构演练医院，结节较前缩小。",
            True,
        ),
        ("右肺上叶结节2026-09-12 09:30 · 虚构影像医院 · 胸部 CT 示直径 5.2 mm。", True),
        ("右肺上叶结节复查记录 2026-09-12 09:30，未见增大。", True),
        (
            "右肺上叶结节预约日期 2026-09-12 09:30，检查医院：虚构医院，较前缩小，复查地点为虚构院。",
            True,
        ),
        ("右肺上叶结节已于2026-09-12 09:30完成胸部 CT 检查，较前未见增大。", True),
        ("右肺上叶结节9月12日上午九点半复查 CT 示直径 5.2 mm。", True),
        ("右肺上叶结节复查时间：2026-09-12 09:30，直径约6毫米。", True),
        ("右肺上叶结节2026-09-12 09:30 已完成复查，本次未评价。", False),
        ("右肺上叶结节直径 5.2 mm，已预约2026-09-12 09:30复查。", True),
        ("右肺上叶结节已完成复查，报告待出。", False),
        ("右肺上叶结节手续办妥，院方稍后回电。", False),
        ("右肺上叶结节已缴费，等门诊短信。", False),
        ("右肺上叶结节复查已预约，检查方式同前。", False),
        ("右肺上叶结节扫描方案较前未变。", False),
        ("右肺上叶结节复查结果显示尚未签发。", False),
        ("右肺上叶结节本次复查，未复发。", True),
        ("右肺上叶结节已复查，仍呈磨玻璃样。", True),
        ("右肺上叶结节待取报告，体积减小。", True),
        ("右肺上叶结节交回材料，实性成分增多。", True),
        ("右肺上叶结节报告显示已完成。", False),
        ("右肺上叶结节复查 CT 示磨玻璃影待取报告。", True),
        ("右肺上叶结节已复查，大小无显著变化。", True),
        ("右肺上叶结节本次复查已钙化。", True),
        (PENDING_REPORT, False),
        (PENDING_NOTICE, False),
        ("右肺上叶结节复查已预约，等待通知。", False),
        ("右肺上叶结节复查预约成功，正在排队。", False),
        ("右肺上叶结节报告已上传，等待医生阅片。", False),
        ("右肺上叶结节已领取报告，影像科窗口办理完毕。", False),
        ("右肺上叶结节复查已预约，左肺下叶结节较前缩小。", False),
        ("右肺上叶结节复查已预约，等待医生判断是否增大。", False),
        ("右肺上叶结节报告待领取，本次未评价。", False),
        ("右肺上叶结节已预约，复查时间未变。", False),
        ("右肺上叶结节尚未见复查报告。", False),
        ("右肺上叶结节复查报告显示已预约。", False),
        ("右肺上叶结节预约日期较前无变化。", False),
        ("右肺上叶结节复查已预约而左肺下叶结节稳定。", False),
        ("右肺上叶结节已预约 1 mm 薄层胸部 CT。", False),
        ("右肺上叶结节复查预约时间未见变化。", False),
        ("右肺上叶结节复查已完成，患者情况稳定。", False),
        ("右肺上叶结节待复查，本轮缺少依据。", False),
        ("右肺上叶结节已开单，等医院来电。", False),
        ("右肺上叶结节已预约复查本次较前未见增大。", True),
        ("右肺上叶结节报告待领取但本次对照稳定。", True),
        ("右肺上叶结节本次复查未见变化。", True),
        ("右肺上叶结节复查报告写明实性成分减少。", True),
        ("右肺上叶结节复查未显示明确进展。", True),
        ("右肺上叶结节复查已预约，大小未变。", True),
        ("右肺上叶结节复查已预约，较前未见增大。", True),
        ("右肺上叶结节复查 CT 示磨玻璃影，报告待领取。", True),
        ("右肺上叶结节直径 5.2 mm，报告待领取。", True),
        ("右肺上叶结节已完成胸部 CT 示边界清楚，报告待领取。", True),
        ("右肺上叶结节复查已完成，形态不规则。", True),
        ("右肺上叶结节已领取报告，与前片对照无明显变化。", True),
        ("右肺上叶结节复查报告已提交。", False),
        ("右肺上叶结节复查材料已签收。", False),
        ("右肺上叶结节已收到报告。", False),
        ("右肺上叶结节复查材料已核实。", False),
        ("右肺上叶结节未能完成胸部CT复查。", False),
        ("右肺上叶结节检查报告审核中。", False),
        ("右肺上叶结节已赴约。", False),
        ("右肺上叶结节复查日期为2026-09-12。", False),
        ("右肺上叶结节本次已复查，暂无结果。", False),
        ("右肺上叶结节仅登记，待补充资料。", False),
        ("右肺上叶结节已完成胸部 CT 检查，较前增大。", True),
        ("右肺上叶结节9月12日复查CT示直径5.3毫米。", True),
        ("右肺上叶结节复查结果较前未见增大，报告已提交。", True),
        ("右肺上叶结节已收到报告，较前未见明显增大。", True),
        ("右肺上叶结节，与左肺下叶结节均较前缩小。", True),
        ("右肺上叶结节复查胸部 CT 未见复发征象。", True),
        ("右肺上叶结节已完成复查，直径约5.2 mm。", True),
        ("右肺上叶结节既往为 5mm，本次为 6mm。", True),
        ("右肺上叶结节未复发。", True),
        ("右肺上叶结节对照前片，密度减低。", True),
    ],
)
def test_worker_and_medical_decision_use_signed_text(
    doctor, nurse, bound, database, text, positive
):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, patient):
        vid = report(text, [fact(text, assessment="evaluated")], [])
        before = doc.get(url)
        assert before["status"] == "OPEN"
        assert before["task"]["status"] == "PENDING_REVIEW"
        assert not patient.get(url)["result"]
        issues = findings(doc, pid)
        with Session(engine()) as db:
            chart = Chart(db, pid)
            (candidate,) = chart.candidates()
            assert candidate.version.id == vid
            assert candidate.fact["assessment"] == "evaluated"
            (span,) = candidate.fact["evidence"]
            assert (span["quote"], span["start"], span["end"]) == (text, 0, len(text))
            assert supported(candidate, chart.targets[before["targetId"]]) is positive
        if positive:
            assert not issues
            verify(doc, url, vid, text)
            doc.post(url + "/completion-reviews", completion(doc.get(url), vid))
            assert patient.get(url)["result"]
            assert doc.get(url)["task"]["status"] == "COMPLETED"
            return

        (issue,) = issues
        assert issue["kind"] == "INSUFFICIENT"
        assert issue["versionIds"] == [vid]
        refused = verify(doc, url, vid, text, status=409)
        assert refused["code"] == "STATE_CONFLICT" and "评价" in refused["message"]
        blocked = doc.post(
            url + "/completion-reviews", completion(before, vid), status=409
        )
        assert blocked["code"] == "REVIEW_REQUIRED"
        assert not patient.get(url)["result"]
        after = doc.get(url)
        assert after["task"] == before["task"] and after["version"] == before["version"]
        with Session(engine()) as db:
            assert not set(db.scalars(select(Decision.decision))) & {
                "CONFIRM_TARGET",
                "CONFIRM_COMPLETE",
            }
            assert list(db.scalars(select(Publication.id))) == [
                before["published"]["id"]
            ]
            assert db.scalar(
                select(Responsibility.id).filter_by(
                    task_id=before["task"]["id"], valid_to=None
                )
            )
            errors = db.scalars(select(Audit).filter_by(category="ERROR"))
            assert {(x.action, x.request_id) for x in errors} == {
                ("confirmTarget", refused["requestId"]),
                ("complete", blocked["requestId"]),
            }
        doc.post(
            url + "/supplement-requests",
            version(
                after,
                reportVersionId=vid,
                reason="请补交本次目标评价",
                findingId=issue["id"],
            ),
        )
        assert patient.get(url)["task"]["needsSupplement"]


@pytest.mark.parametrize(
    "text,quote,selected",
    [
        (
            "本次临床资料仅提及右肺上叶结节，暂无评价资料。",
            "临床资料仅提及右肺上叶结节",
            "本次临床资料仅提及右肺上叶结节，暂无评价资料。",
        ),
        (
            "撤回右肺上叶结节稳定的比较结论。",
            "右肺上叶结节稳定",
            "撤回右肺上叶结节稳定的比较结论。",
        ),
        (
            "右肺上叶结节较前增大。右肺上叶结节本次未评价。",
            "右肺上叶结节较前增大。",
            "右肺上叶结节较前增大。",
        ),
    ],
)
def test_partial_or_contradicted_statement(
    doctor, nurse, bound, database, text, quote, selected
):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, patient):
        vid = report(text, [fact(quote, assessment="evaluated")], [])
        assert [f["kind"] for f in findings(doc, pid)] == ["INSUFFICIENT"]
        verify(doc, url, vid, selected, status=409)
        assert not patient.get(url)["result"]


@pytest.mark.parametrize(
    "line",
    [
        PENDING_REPORT,
        PENDING_NOTICE,
        "右肺上叶结节本次暂不作评价。",
        "复查目的：右肺上叶结节;左肺下叶结节较前缩小。",
        "右肺上叶结节未在本次扫描范围内。",
        "右肺上叶结节此次未被评价。",
        "右肺上叶结节仅列为复查对象。",
        "右肺上叶结节本次未予描述。",
        "右肺上叶结节无相关评价。",
        "右肺上叶结节下月复查。",
        "右肺上叶结节已预约复查。",
        "右肺上叶结节复查预约时间：2026-09-12 09:30。",
        "右肺上叶结节预约日期 2026-09-12 09:30，检查医院：虚构院外。",
        "右肺上叶结节已完成胸部 CT 检查。",
        "右肺上叶结节复查报告已提交。",
        "右肺上叶结节不属于此次检查范围。",
        "右肺上叶结节，3个月后复查胸部 CT。",
    ],
)
def test_completion_rechecks_old_verification(doctor, nurse, bound, monkeypatch, line):
    """Simulate a pre-upgrade review via the old acceptance behavior, never edit the DB."""
    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    vid = deliver(nurse, url, task, submit(patient, url, line))

    def legacy_review(ctx, r, plan, active, b):
        return [
            *b["attribution"],
            {
                "versionId": plan.source_version_id,
                "quote": b["anchorQuote"],
                "start": 0,
                "end": len(b["anchorQuote"]),
            },
        ]

    with monkeypatch.context() as previous:
        previous.setattr("backend.services.reviews.target_review", legacy_review)
        verify(doctor, url, vid, line)
    current = doctor.get(url)
    assert not current["verification"]["current"]
    result = doctor.post(
        url + "/completion-reviews", completion(current, vid), status=409
    )
    assert "评价" in result["message"]
    assert not patient.get(url)["result"]
    assert doctor.get(url)["task"]["status"] == "PENDING_REVIEW"
    with Session(engine()) as db:
        decisions = list(db.scalars(select(Decision.decision)))
        assert decisions.count("CONFIRM_TARGET") == 1
        assert "CONFIRM_COMPLETE" not in decisions
        assert db.scalar(
            select(Responsibility.id).filter_by(
                task_id=current["task"]["id"], valid_to=None
            )
        )


@pytest.mark.parametrize(
    "note,should_flag",
    [
        ("右肺上叶结节原比较意见撤销，本次没有进行评价。", True),
        ("撤回原评价结论，需重新核实。", True),
        ("右肺上叶结节原比较结论维持。", False),
        ("撤销左肺下叶结节对照结论。", False),
        ("右肺上叶结节不在扫描范围内。", True),
        ("左肺下叶结节未在扫描范围内。", False),
        ("仅建议下次复查右肺上叶结节。", False),
    ],
)
def test_omitted_addendum_reversal_requires_review(
    doctor, nurse, bound, database, note, should_flag
):
    with context(doctor, nurse, bound, database) as (doc, pid, url, report, patient):
        text = "右肺上叶结节对比后形态如前。"
        parent = report(text, [fact(text, assessment="evaluated")], [])
        supplement = report(note, [], [], parent)
        issues = findings(doc, pid)
        if should_flag:
            (issue,) = issues
            assert issue["kind"] == "DATA_GAP"
            assert supplement in issue["versionIds"]
            assert "更正" in issue["summary"]
            verify(doc, url, supplement, note, status=409)
            assert (
                verify(doc, url, parent, text, status=409)["code"] == "EVIDENCE_CHANGED"
            )
        else:
            assert not issues
        assert not patient.get(url)["result"]
        assert doc.get(url)["task"]["status"] == "PENDING_REVIEW"


def named_material(doctor, nurse, bound, label, site):
    from .test_plans import plan, register
    from .test_records import sign, target

    pid, patient = bound
    obj = target(doctor, pid, label)
    anchor = label + "，建议复查。"
    original = sign(doctor, pid, obj["id"], anchor)
    source = doctor.get("/reports/" + original["id"])["current"]["id"]
    proposed = dict(plan(pid, obj["id"], source), targetLabel=label)
    row = doctor.post("/followup-plans", {"plan": proposed})
    url = "/rounds/" + row["id"]
    task = register(doctor, doctor.get(url))
    path = "/followup-tasks/" + task["id"]
    assigned = doctor.post(
        path + "/assign", version(task, nurseId=nurse.get("/auth/me")["id"])
    )
    doctor.post(url + "/publications", version(doctor.get(url)))
    nurse.post(path + "/accept", version(assigned))
    prefix = "虚构资料𠮷。"
    line = site + "与既往同层比较大小稳定。"
    vid = deliver(nurse, url, path, submit(patient, url, prefix + line))
    return url, vid, {"quote": line, "start": len(prefix), "anchor": anchor}


@pytest.mark.parametrize(
    "label,site,valid",
    [
        ("右肺上叶后段结节", "右肺上叶后段结节", True),
        ("右肺上叶后段结节", "右肺上叶前段结节", False),
        ("右肺上叶后段结节", "左肺上叶后段结节", False),
        ("右肺上叶后段结节", "右肺上叶结节", False),
        ("右肺上叶结节1", "右肺上叶结节10", False),
        ("右肺上叶结节１", "右肺上叶结节１０", False),
        ("右肺上叶结节A", "右肺上叶结节AB", False),
        ("右肺上叶结节1", "右肺上叶结节1", True),
        ("右肺上叶结节A", "右肺上叶结节A", True),
    ],
)
def test_specific_segment_in_anchor_and_current_material(
    doctor, nurse, bound, label, site, valid
):
    _, patient = bound
    url, vid, citation = named_material(doctor, nurse, bound, label, site)
    reply = verify(
        doctor,
        url,
        vid,
        **citation,
        status=200 if valid else 409,
    )
    if not valid:
        assert "评价" in reply["message"]
    doctor.post(
        url + "/completion-reviews",
        completion(doctor.get(url), vid),
        status=200 if valid else 409,
    )
    assert bool(patient.get(url)["result"]) is valid


def test_old_prefix_review_cannot_complete_another_numbered_target(
    doctor, nurse, bound, monkeypatch
):
    _, patient = bound
    url, vid, citation = named_material(
        doctor, nurse, bound, "右肺上叶结节1", "右肺上叶结节10"
    )
    with monkeypatch.context() as previous:
        previous.setattr(
            "backend.services.assessment_text.mentions",
            lambda target, text: target.label in text,
        )
        verify(doctor, url, vid, **citation)
    current = doctor.get(url)
    assert not current["verification"]["current"]
    assert current["verification"]["citations"]
    doctor.post(url + "/completion-reviews", completion(current, vid), status=409)
    assert doctor.get(url)["task"]["status"] == "PENDING_REVIEW"
    assert not patient.get(url)["result"]


@pytest.mark.parametrize(
    "label,peer",
    [
        ("右肺上叶结节", "右肺上叶结节2"),
        ("右肺上叶结节", "右肺上叶结节乙"),
        ("肺上叶结节", "左肺上叶结节"),
    ],
)
def test_citation_naming_only_a_more_specific_target_cannot_close(
    doctor, nurse, bound, label, peer
):
    from .test_records import target

    pid, patient = bound
    target(doctor, pid, peer)
    url, vid, citation = named_material(doctor, nurse, bound, label, peer)
    assert "评价" in verify(doctor, url, vid, **citation, status=409)["message"]
    doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=409
    )
    assert doctor.get(url)["task"]["status"] == "PENDING_REVIEW"
    assert not patient.get(url)["result"]


def test_new_specific_target_invalidates_old_attribution(doctor, nurse, bound):
    from .test_records import target

    pid, patient = bound
    label = "右肺上叶结节"
    url, vid, citation = named_material(doctor, nurse, bound, label, label + "乙")
    verify(doctor, url, vid, **citation)
    assert doctor.get(url)["verification"]["current"]
    target(doctor, pid, label + "乙")
    current = doctor.get(url)
    assert (
        current["verification"]["citations"] and not current["verification"]["current"]
    )
    doctor.post(url + "/completion-reviews", completion(current, vid), status=409)
    assert not patient.get(url)["result"]


def test_independent_mention_beats_overlapping_labels_without_truncation():
    from backend.services.assessment_text import contains_name

    label = "结节"
    peers = ["结节1", "结节10", "左侧结节"]
    text = "结节10稳定，左侧结节增大，结节5.2mm。"
    assert not contains_name(text, label, 0, 2, peers=peers)
    assert not contains_name(text, label, 0, text.index("，结节5"), peers=peers)
    assert contains_name(text, label, peers=peers)
    assert contains_name("结节2026年9月复查", label, peers=["结节2"])
    assert contains_name("结节1对比稳定", "结节1", peers=peers)


@pytest.mark.parametrize("explicit", [True, False])
def test_heading_does_not_assign_a_peers_assessment(doctor, nurse, bound, explicit):
    from .test_records import target

    pid, patient = bound
    name = "右肺上叶结节"
    target(doctor, pid, name + "乙")
    line = name + ("较前缩小" if explicit else "") + "，" + name + "乙"
    url, vid, citation = named_material(doctor, nurse, bound, name, line)
    expected = 200 if explicit else 409
    verify(doctor, url, vid, **citation, status=expected)
    doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=expected
    )
    assert bool(patient.get(url)["result"]) == explicit


@pytest.mark.parametrize(
    "event",
    [
        "已挂号，等待叫号",
        "已签到，正在候诊",
        "正等门诊电话告知",
        "已完成层厚 1 mm 的扫描",
        "复查项目为 1 mm 薄层 CT",
        "已预约，复查间隔未变",
    ],
)
def test_workflow_needs_its_own_target_observation(event):
    from types import SimpleNamespace

    from backend.services.assessment_text import assessment_supported

    target = SimpleNamespace(label="左下区观察灶", identifier="T-802")
    for suffix in ("", "，与原片对照长径约 7 mm"):
        text = f"{target.label}{event}{suffix}。"
        quote = {"start": 0, "end": len(text)}
        assert assessment_supported(target, text, quote) is bool(suffix)


@pytest.mark.parametrize("finding", ["", "，本次与前片对照大小稳定"])
def test_each_booking_field_has_its_own_limit(finding):
    from types import SimpleNamespace

    from backend.services.assessment_text import assessment_supported

    target = SimpleNamespace(label="右肺上叶结节", identifier="T-904")
    exam, hospital = "甲" * 80, "乙" * 80
    for fields in (f"检查项目 {exam} 医院 {hospital}", f"· {hospital} · {exam}"):
        text = f"{target.label}原预约 2026-09-12 09:30 {fields}{finding}。"
        quote = {"start": 0, "end": len(text)}
        assert assessment_supported(target, text, quote) is bool(finding)


@pytest.mark.parametrize("flip", [True, False])
def test_opposite_side_is_a_distinct_subject_in_one_sentence(flip):
    from types import SimpleNamespace

    from backend.services.assessment_text import assessment_supported

    target = SimpleNamespace(label="左上区观察灶", identifier="FICTION1")
    line = (
        "左上区观察灶对比后变化不明显，右上区观察灶未行比较。"
        if flip
        else "左上区观察灶未行比较，右上区观察灶对比后变化不明显。"
    )
    assert assessment_supported(target, line, {"start": 0, "end": len(line)}) is flip


@pytest.mark.parametrize(
    "label,peer",
    [
        ("甲状腺结节1", "甲状腺结节2"),
        ("肝S6结节", "肝S7结节"),
        ("左肾囊肿", "左肾结石"),
    ],
)
def test_booking_is_not_the_next_registered_targets_finding(
    doctor, nurse, bound, label, peer
):
    from .test_records import target

    pid, patient = bound
    target(doctor, pid, peer)
    line = label + "已预约复查，" + peer
    url, vid, citation = named_material(doctor, nurse, bound, label, line)
    assert "评价" in verify(doctor, url, vid, **citation, status=409)["message"]
    doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=409
    )
    assert not patient.get(url)["result"]


@pytest.mark.parametrize(
    "template,valid",
    [
        ("{a}已预约，{b}大小稳定。", False),
        ("{a}已预约，{code}大小稳定。", False),
        ("{a}已预约，右肺上叶结节较前缩小。", False),
        ("{a}较前缩小，{b}与四月片比较稳定。", True),
        ("{a}较前缩小，{b}本次未评价。", True),
        ("{a}与{b}均较前缩小。", True),
    ],
)
def test_identifiers_must_resolve_the_observation_not_just_the_heading(
    doctor, nurse, bound, template, valid
):
    from .test_records import target

    pid, patient = bound
    url, task = setup(doctor, pid, nurse)
    a = doctor.get(url)["target"]
    other = target(doctor, pid, a["label"], "另一定位")
    (b,) = [
        t
        for t in doctor.get("/followup-targets", body={"patientId": pid})["items"]
        if t["id"] == other["id"]
    ]

    def name(t):
        return f"{t['label']}（{t['identifier']}）"

    line = template.format(a=name(a), b=name(b), code=b["identifier"])
    vid = deliver(nurse, url, task, submit(patient, url, line))
    status = 200 if valid else 409
    verify(doctor, url, vid, line, status=status)
    doctor.post(
        url + "/completion-reviews", completion(doctor.get(url), vid), status=status
    )
    assert bool(patient.get(url)["result"]) == valid


@pytest.mark.parametrize(
    "text,valid",
    [
        ("右肺上叶结节已预约，甲状腺结节与前片对照稳定。", False),
        ("右肺上叶结节与右肺上叶结节乙中仅评价后者。", False),
        ("右肺上叶结节已预约而右肺上叶结节乙与原片对照稳定。", False),
        ("右肺上叶结节较前变小，甲状腺结节本次未评价。", True),
        ("右肺上叶结节和右肺上叶结节乙均较前变小。", True),
    ],
)
def test_worker_resolves_registered_subjects_before_accepting_an_evaluation(
    doctor, nurse, bound, database, text, valid
):
    from .test_records import target

    with context(doctor, nurse, bound, database) as (doc, pid, url, report, patient):
        target(doc, pid, "甲状腺结节")
        target(doc, pid, "右肺上叶结节乙")
        vid = report(text, [fact(text, assessment="evaluated")], [])
        assert [f["kind"] for f in findings(doc, pid)] == (
            [] if valid else ["INSUFFICIENT"]
        )
        verify(doc, url, vid, text, status=200 if valid else 409)
        assert doc.get(url)["status"] == "OPEN" and not patient.get(url)["result"]


@pytest.mark.parametrize(
    "other,valid",
    [
        ("甲状腺结节本轮尚未评价。", True),
        ("甲状腺结节已预约，右肺上叶结节本轮尚未评价。", False),
        ("本轮尚未评价，甲状腺结节较前稳定。", False),
        ("甲状腺结节较前稳定，撤回原评价结论。", False),
    ],
)
def test_unresolved_peer_in_a_separate_sentence(
    doctor, nurse, bound, database, other, valid
):
    from .test_records import target

    with context(doctor, nurse, bound, database) as (doc, pid, url, report, patient):
        target(doc, pid, "甲状腺结节")
        quote = "右肺上叶结节长径约 6.1 mm，报告已领取。"
        vid = report(quote + other, [fact(quote, assessment="evaluated")], [])
        assert [f["kind"] for f in findings(doc, pid)] == (
            [] if valid else ["INSUFFICIENT"]
        )
        status = 200 if valid else 409
        verify(doc, url, vid, quote, status=status)
        doc.post(
            url + "/completion-reviews", completion(doc.get(url), vid), status=status
        )
        assert bool(patient.get(url)["result"]) is valid
