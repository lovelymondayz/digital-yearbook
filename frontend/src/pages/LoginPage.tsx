import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Mail, BookOpen, ShieldCheck } from "lucide-react";
import { authAPI } from "../lib/api";
import { useAuthStore } from "../store/auth";

export default function LoginPage() {
  const navigate = useNavigate();
  const { setAuth } = useAuthStore();
  const [step, setStep] = useState<"request" | "verify">("request");
  const [nim, setNim] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const requestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      await authAPI.requestOtp(nim.trim(), email.trim());
      setNotice("If this NIM and email match, a 6-digit code has been sent. It expires in 5 minutes.");
      setStep("verify");
    } catch {
      setError("Could not send the code. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const verifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await authAPI.verifyOtp(nim.trim(), email.trim(), code.trim());
      setAuth(res.data.user, res.data.tokens.access_token, res.data.tokens.refresh_token);
      navigate("/");
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: { message?: string } } } };
      setError(axiosErr?.response?.data?.error?.message || "Invalid or expired code");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md"
      >
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-lg bg-gradient-to-br from-primary to-primary flex items-center justify-center mx-auto mb-4">
            <BookOpen className="w-8 h-8 text-text" />
          </div>
          <h1 className="text-2xl font-bold text-text">Thamrin Digital Yearbook</h1>
          <p className="text-text/50 mt-1">
            {step === "request" ? "Sign in with your NIM and email" : "Enter the code we emailed you"}
          </p>
        </div>

        <div className="card">
          {error && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-md p-3 mb-4 text-red-400 text-sm">
              {error}
            </div>
          )}
          {notice && (
            <div className="bg-primary-subtle border border-primary/20 rounded-md p-3 mb-4 text-sm">
              {notice}
            </div>
          )}

          {step === "request" ? (
            <form onSubmit={requestCode} className="space-y-4">
              <div>
                <label className="block text-sm text-text/60 mb-1">NIM</label>
                <input
                  type="text"
                  value={nim}
                  onChange={(e) => setNim(e.target.value)}
                  placeholder="e.g. 1035252001"
                  className="input"
                  required
                />
              </div>
              <div>
                <label className="block text-sm text-text/60 mb-1">Email</label>
                <div className="relative">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-text/40" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    className="input pl-11"
                    required
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {loading ? "Sending…" : "Send login code"}
              </button>
            </form>
          ) : (
            <form onSubmit={verifyCode} className="space-y-4">
              <div>
                <label className="block text-sm text-text/60 mb-1">6-digit code</label>
                <div className="relative">
                  <ShieldCheck className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-text/40" />
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="000000"
                    className="input pl-11 tracking-[0.4em]"
                    required
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading || code.length !== 6}
                className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {loading ? "Verifying…" : "Sign in"}
              </button>
              <button
                type="button"
                onClick={() => { setStep("request"); setCode(""); setNotice(""); }}
                className="w-full text-sm text-text/60 hover:text-text"
              >
                Use a different NIM or email
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-text/50 text-sm mt-6">
          Need help? Contact <Link to="/" className="text-primary hover:underline">Thamrin University</Link>
        </p>
      </motion.div>
    </div>
  );
}
