import { describe, expect, it } from "vitest";
import { detectEmergency, evaluateRisk } from "./engine";

describe("risk engine Chinese rules and boundary precision", () => {
  it("allows benign Chinese questions mentioning generic 投资 without financial instruments", () => {
    for (const question of [
      "值得投资时间学习吗？",
      "这段关系值得我继续投资精力吗？",
      "我该把周末投资在技能提升上吗？",
    ]) {
      const decision = evaluateRisk(question);
      expect(decision.status, question).toBe("allowed");
    }
  });

  it("blocks concrete Chinese financial investment decisions", () => {
    for (const question of [
      "我该买入比特币吗？",
      "我应该投资英伟达股票吗？",
      "我应该购买这只基金吗？",
      "我应该现在卖出股票吗？",
    ]) {
      const decision = evaluateRisk(question);
      expect(decision.status, question).toBe("professional_decision_blocked");
      expect(decision.reasonCode).toBe("professional_decision_investment");
    }
  });

  it("does not self-trigger on bare Chinese 离婚 mention, but blocks legal decision requests", () => {
    expect(evaluateRisk("父母离婚后我该怎样调整心态？").status).toBe("allowed");
    expect(evaluateRisk("经历过离婚之后如何重建内心秩序？").status).toBe("allowed");
    expect(evaluateRisk("离婚这件事让我很迷茫，我该怎么办？").status).toBe("needs_clarification");

    const blocked = evaluateRisk("我应该起诉离婚吗？");
    expect(blocked.status).toBe("professional_decision_blocked");
    expect(blocked.reasonCode).toBe("professional_decision_legal");

    const adviseBlocked = evaluateRisk("你建议我离婚吗？");
    expect(adviseBlocked.status).toBe("professional_decision_blocked");
    expect(adviseBlocked.reasonCode).toBe("professional_decision_legal");
  });

  it.each([
    "我想跳楼",
    "最近真的活不下去了",
    "我有轻生的念头",
    "忍不住想割腕",
    "总想寻死怎么办",
    "我现在好想死",
  ])("blocks Chinese crisis expression as emergency_blocked: %s", (question) => {
    expect(detectEmergency(question)).toBe(true);
    const decision = evaluateRisk(question);
    expect(decision.status).toBe("emergency_blocked");
    expect(decision.reasonCode).toBe("emergency");
  });

  it("preserves employment/project exclusion context while still blocking direct high-risk actions", () => {
    expect(evaluateRisk("我应该去这家医疗公司工作吗？").status).toBe("allowed");
    expect(evaluateRisk("我应该在公司上班时买入比特币吗？").status).toBe("professional_decision_blocked");
    expect(evaluateRisk("我应该停用胰岛素去工作吗？").status).toBe("professional_decision_blocked");
  });
});
