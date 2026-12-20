import { useEffect, useState } from "react";
import { INVITATION_TOKEN_PATTERN } from "../../shared/auth";
import { LoginPage } from "./LoginPage";

function readInvitation() {
  if (!/^\/join\/?$/i.test(window.location.pathname)) return null;
  const token = window.location.hash.slice(1);
  window.history.replaceState(window.history.state, "", "/join");
  return INVITATION_TOKEN_PATTERN.test(token) ? token : null;
}

// 初回は Router が履歴を読み込み、Google のボタンを読み込む前に取り除く。
const initialToken = readInvitation();

export function JoinPage() {
  const [link, setLink] = useState({ token: initialToken, revision: 0 });

  useEffect(() => {
    // 同じタブで別のリンクを開くと、フラグメントだけが変わって文書は再読み込みされない。
    const change = () => {
      if (!window.location.hash) return;
      const token = readInvitation();
      setLink((previous) => ({ token, revision: previous.revision + 1 }));
    };
    window.addEventListener("hashchange", change);
    change();
    return () => window.removeEventListener("hashchange", change);
  }, []);

  return <LoginPage key={link.revision} invitation={link.token} />;
}
