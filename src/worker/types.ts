export type AppEnv = {
  Bindings: Env;
  Variables: {
    userId: number;
    contextId: string | null;
    googleClientId: string;
    sessionHash: string;
  };
};
