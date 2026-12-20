import { unstable_readConfig } from "wrangler";
import { deploymentIssue } from "./admin";

// wrangler deploy と同様に、Vite が生成した配信設定を優先する。
const issue = deploymentIssue(unstable_readConfig({}, { useRedirectIfAvailable: true }));
if (issue) {
  console.error(issue);
  process.exitCode = 1;
}
