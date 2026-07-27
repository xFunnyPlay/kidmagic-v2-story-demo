import { readFileSync } from "node:fs";

const fixtureUrl = new URL(
  "../tests/fixtures/dual_value_cases.json",
  import.meta.url,
);
const fixture = JSON.parse(readFileSync(fixtureUrl, "utf8"));
const categoryNames = {
  RES: "尊重儿童表达",
  CRE: "创造性思维",
  FLOW: "对话节奏",
};

console.log(`KidMagic 双价值案例 ${fixture.version}`);
console.log(`共 ${fixture.cases.length} 个产品案例（本命令不调用模型）`);

for (const category of ["RES", "CRE", "FLOW"]) {
  const categoryCases = fixture.cases.filter(
    (behaviorCase) => behaviorCase.category === category,
  );
  console.log("");
  console.log(`${category}｜${categoryNames[category]}｜${categoryCases.length} 个`);

  for (const behaviorCase of categoryCases) {
    console.log(`- ${behaviorCase.id}: ${behaviorCase.purpose}`);
  }
}

console.log("");
console.log("说明：这里展示的是产品期望目录，不代表真实模型案例已经全部通过。");
console.log("代码护栏请运行：npm run test:dual-value");
