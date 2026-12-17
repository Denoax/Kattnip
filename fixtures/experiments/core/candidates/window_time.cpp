#include "window_io.hpp"

long long best(vector<Window> windows) {
    int horizon = 0;
    for (Window w : windows) horizon = std::max(horizon, w.end);
    vector<vector<Window>> ending(horizon + 1);
    for (Window w : windows) ending[w.end].push_back(w);
    vector<long long> value(horizon + 1);
    for (int time = 1; time <= horizon; ++time) {
        value[time] = value[time - 1];
        for (Window w : ending[time])
            value[time] = std::max(value[time], value[w.begin] + w.weight);
    }
    return value[horizon];
}
