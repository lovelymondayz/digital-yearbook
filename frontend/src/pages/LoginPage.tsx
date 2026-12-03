import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Mail, BookOpen, ShieldCheck, User, IdCard } from "lucide-react";
import { authAPI } from "../lib/api";
import { useAuthStore } from "../store/auth";

export default function LoginPage() {
  const navigate = useNavigate();
  const { setAuth } = useAuthStore();
  const [step, setStep] = useState<"request" | "verify">("request");
  const [role, setRole] = useState<"mahasiswa" | "admin" | "super_admin">("mahasiswa");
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
      await authAPI.requestOtp(nim.trim(), email.trim(), role);
      setNotice("If this identity matches, a 6-digit code has been sent. It expires in 5 minutes.");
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
      const res = await authAPI.verifyOtp(nim.trim(), email.trim(), code.trim(), role);
      setAuth(res.data.user, res.data.tokens.access_token, res.data.tokens.refresh_token);
      navigate("/");
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: { message?: string } } } };
      setError(axiosErr?.response?.data?.error?.message || "Invalid or expired code");
    } finally {
      setLoading(false);
    }
  };

  const isThamrinEmail = email.trim().endsWith("@thamrin.ac.id");

  return (
    <div className="h-screen bg-bg flex flex-col lg:flex-row overflow-hidden">
      {/* Left: login form */}
      <div className="w-full lg:w-2/5 flex flex-col items-center justify-center px-6 py-8 sm:px-12">
        <div className="w-full max-w-sm">
          <div className="flex items-center justify-center lg:justify-start">
            <div className="w-12 h-12 rounded-lg bg-gradient-to-br from-primary to-primary flex items-center justify-center mb-4 mr-3">
              <BookOpen className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-2xl font-bold text-black tracking-tight">
              Thamrin Digital Yearbook
            </h1>
          </div>
          <p className="text-center lg:text-left text-black/80 mt-1 text-sm">
            Sign in to view the graduation album
          </p>

          <div className="card mt-8">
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

            <AnimatePresence mode="wait">
              <motion.div
                key={step}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25 }}
              >
                {step === "request" ? (
                  <form onSubmit={requestCode} className="space-y-4">
                    {/* Role selector */}
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setRole("mahasiswa")}
                        className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                          role === "mahasiswa"
                            ? "border-primary bg-primary text-white"
                            : "border-border text-text hover:bg-surface-alt"
                        }`}
                      >
                        <User className="w-4 h-4" /> Mahasiswa
                      </button>
                      <button
                        type="button"
                        onClick={() => setRole("admin")}
                        className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                          role === "admin"
                            ? "border-primary bg-primary text-white"
                            : "border-border text-text hover:bg-surface-alt"
                        }`}
                      >
                        <IdCard className="w-4 h-4" /> Admin
                      </button>
                      <button
                        type="button"
                        onClick={() => setRole("super_admin")}
                        className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                          role === "super_admin"
                            ? "border-primary bg-primary text-white"
                            : "border-border text-text hover:bg-surface-alt"
                        }`}
                      >
                        <ShieldCheck className="w-4 h-4" /> Super Admin
                      </button>
                    </div>

                    {/* Identity field depends on role */}
                    {role === "admin" ? (
                      <div>
                        <label className="block text-sm text-text/60 mb-1">NIK</label>
                        <input
                          type="text"
                          value={nim}
                          onChange={(e) => setNim(e.target.value)}
                          placeholder="e.g. 3202123123212321"
                          className="input"
                          required={!isThamrinEmail}
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-sm text-text/60 mb-1">NIM</label>
                        <input
                          type="text"
                          value={nim}
                          onChange={(e) => setNim(e.target.value)}
                          placeholder="e.g. 1035252001"
                          className="input"
                          required={!isThamrinEmail}
                        />
                      </div>
                    )}

                    {/* Email field */}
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
                      {isThamrinEmail && role !== "admin" && (
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="text-xs text-black/60">OTP via email — NIM not required</span>
                          <span className="text-xs font-mono text-primary">@thamrin.ac.id</span>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="btn-primary-white w-full flex items-center justify-center gap-2 disabled:opacity-50"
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
                      className="btn-primary-white w-full flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      {loading ? "Verifying…" : "Sign in"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStep("request");
                        setCode("");
                        setNotice("");
                        setRole("mahasiswa");
                      }}
                      className="w-full text-sm text-text/60 hover:text-text"
                    >
                      Use a different NIM or email
                    </button>
                  </form>
                )}
              </motion.div>
            </AnimatePresence>
          </div>

          <p className="text-center text-xs text-white/40 mt-3">
            For SIAKAD login, use your registered email address as your identity field.
          </p>
          <p className="text-center text-text/50 text-sm mt-6">
            Need help? Contact{" "}
            <Link to="/" className="text-primary hover:underline">
              Thamrin University
            </Link>
          </p>
        </div>
      </div>

      {/* Right: graduation picture */}
      <div className="relative w-full lg:w-3/5 h-full flex-none hidden lg:block">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
        >
          <img src="/header-mainpage.jpeg" alt="Graduation ceremony" className="absolute inset-0 w-full h-full object-contain" />
        </motion.div>
        <div className="absolute inset-0 bg-gradient-to-t from-primary/10 via-transparent to-transparent" />
        <div className="absolute bottom-6 left-6 right-6">
          <p className="text-sm font-medium tracking-wide text-text/70">
            Thamrin University · Graduation Album
          </p>
        </div>
      </div>
    </div>
  );
}
