// .dev.vars の有無や配信用の設定によらず、環境固有の値は実行時に検証する。
type Env = Omit<WranglerEnv, "GOOGLE_CLIENT_ID" | "DEBUG_TOOLS"> & {
  GOOGLE_CLIENT_ID?: string;
  DEBUG_TOOLS?: string;
};
