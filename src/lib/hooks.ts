import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { fetchAds, fetchCosts, fetchOrders } from "./data";
import { computeDre } from "./finance";

export function usePeriod(from?: string, to?: string) {
  const orders = useQuery({ queryKey: ["orders", from, to], queryFn: () => fetchOrders(from, to) });
  const costs = useQuery({ queryKey: ["costs"], queryFn: fetchCosts });
  const ads = useQuery({ queryKey: ["ads", from, to], queryFn: () => fetchAds(from, to) });
  const dre = useMemo(
    () => computeDre(orders.data ?? [], costs.data?.map ?? {}, (ads.data ?? []).reduce((s, a) => s + Number(a.amount), 0)),
    [orders.data, costs.data, ads.data],
  );
  return { orders: orders.data ?? [], costs: costs.data?.map ?? {}, dre, loading: orders.isLoading || costs.isLoading, error: orders.error };
}
