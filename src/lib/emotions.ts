export interface EmotionMeta {
  key: string;
  label: string;
}

const EMOTION_LABELS: Record<string, string> = {
  neutral: "Bình thường",
  happy: "Vui vẻ",
  laughing: "Cười lớn",
  funny: "Hài hước",
  sad: "Buồn",
  angry: "Tức giận",
  crying: "Khóc",
  loving: "Yêu thích",
  embarrassed: "Ngại ngùng",
  surprised: "Ngạc nhiên",
  shocked: "Sốc",
  thinking: "Đang suy nghĩ",
  winking: "Nháy mắt",
  cool: "Ngầu",
  relaxed: "Thư giãn",
  delicious: "Ngon miệng",
  kissy: "Hôn gió",
  confident: "Tự tin",
  sleepy: "Buồn ngủ",
  silly: "Nghịch ngợm",
  confused: "Bối rối",
  warning: "Cảnh báo",
  cancel: "Lỗi",
  link: "Kích hoạt",
};

export function getEmotionMeta(emotion?: string): EmotionMeta {
  const key = (emotion || "neutral").toLowerCase().trim();
  return {
    key: EMOTION_LABELS[key] ? key : "neutral",
    label: EMOTION_LABELS[key] || "XiaoZhi",
  };
}
