import jwt from "jsonwebtoken";

const MIN_SECRET_LENGTH = 32;
// 舊版程式碼寫死在 repo 裡的預設金鑰，任何讀過程式碼的人都知道，設成這個值等於沒設
const KNOWN_PUBLIC_SECRETS = new Set(["eeclass-dev-secret-change-in-production"]);
const ALGORITHM = "HS256";

const expiresIn = () => process.env.JWT_EXPIRES_IN || "7d";

function secret() {
  const value = process.env.JWT_SECRET || "";
  if (value.length < MIN_SECRET_LENGTH || KNOWN_PUBLIC_SECRETS.has(value)) {
    throw new Error(
      `JWT_SECRET 未設定、長度不足 ${MIN_SECRET_LENGTH} 個字元，或使用了公開的預設值。` +
        `請在 backend/.env 設定一組隨機金鑰（產生方式見 .env.example）`,
    );
  }
  return value;
}

/** 啟動時呼叫：金鑰不安全就拒絕啟動，避免簽出可被偽造的 token */
export function assertJwtSecret() {
  secret();
}

export function signAccessToken(username, role) {
  return jwt.sign({ sub: username, role }, secret(), { algorithm: ALGORITHM, expiresIn: expiresIn() });
}

export function verifyAccessToken(token) {
  return jwt.verify(token, secret(), { algorithms: [ALGORITHM] });
}
