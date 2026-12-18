import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { fetchAds, fetchCosts, fetchOrders } from "./data";
import { computeDre } from "./finance";

export function usePeriod(from?: string, to?: string) {
  const orders = useQuery({ queryKey: ["orders", from, to], queryFn: () => fetchOrders(from, to), staleTime: 60_000 });
  const costs = useQuery({ queryKey: ["costs"], queryFn: fetchCosts, staleTime: 5 * 60_000 });
  // Aba ADS só entra no DRE de 2026 em diante; período encerrado antes
  // disso nem consulta ad_expenses (2024/2025 seguem nos 10% por venda).
  const needsAds = !to || to > "2026-01-01";
  const ads = useQuery({
    queryKey: ["ads", from, to],
    queryFn: () => fetchAds(from, to),
    enabled: needsAds,
    staleTime: 60_000,
  });
  const adExpenses = useMemo(
    () => (needsAds ? (ads.data ?? []).map((e) => ({ month: e.month, amount: Number(e.amount) })) : []),
    [needsAds, ads.data],
  );
  const dre = useMemo(
    () => computeDre(orders.data ?? [], costs.data?.map ?? {}, adExpenses),
    [orders.data, costs.data, adExpenses],
  );
  return {
    orders: orders.data ?? [],
    costs: costs.data?.map ?? {},
    costNames: costs.data?.names ?? {},
    adExpenses,
    dre,
    loading: orders.isLoading || costs.isLoading || (needsAds && ads.isLoading),
    error: orders.error,
  };
}
